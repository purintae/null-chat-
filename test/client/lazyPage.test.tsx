import { act, Component, Suspense, useState, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyPage } from '@/client/lazyPage';
import { SPECULATIVE_CHUNK_HOOK, STALE_GUARD_BODY } from '@/client/lib/staleChunk';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

/** A page module whose import resolves when the test says so; counts how often it was asked for. */
function held() {
  let arrive!: () => void;
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  const load = vi.fn(async () => {
    await arrived;
    return function Page({ name }: { name: string }) {
      const [count, setCount] = useState(0);
      return (
        <button type="button" onClick={() => setCount((n) => n + 1)}>
          {name} {count}
        </button>
      );
    };
  });
  return { load, arrive: () => act(async () => arrive()) };
}

const show = (node: ReactNode) => root.render(<Suspense fallback={<p>fallback</p>}>{node}</Suspense>);

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <p>failed</p> : this.props.children;
  }
}
/** Renders `node` in a boundary (a new one for each `key`) and a Suspense, with React's error log quiet. */
async function inBoundary(key: string, node: ReactNode) {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await act(async () => root.render(<Boundary key={key}>{<Suspense fallback={<p>fallback</p>}>{node}</Suspense>}</Boundary>));
  } finally {
    quiet.mockRestore();
  }
}

/** A page module whose import fails `fails` times (a chunk that could not load), then loads. */
function flaky(fails: number) {
  let left = fails;
  return vi.fn(async () => {
    if (left-- > 0) throw new TypeError('Failed to fetch dynamically imported module');
    return function Page({ name }: { name: string }) {
      return <p>{name}</p>;
    };
  });
}

it('before its code is in: the fallback, then the page', async () => {
  const code = held();
  const Page = lazyPage(code.load);
  await act(async () => show(<Page name="ห้อง" />));
  expect(host.textContent).toBe('fallback');
  await code.arrive();
  expect(host.textContent).toBe('ห้อง 0');
  expect(code.load).toHaveBeenCalledTimes(1);
});

it('once preloaded it renders in the same commit: no fallback, not even for a frame', async () => {
  const code = held();
  const Page = lazyPage(code.load);
  const preloaded = Page.preload();
  await code.arrive();
  await preloaded;
  // A synchronous act: a page that suspended would leave the fallback here.
  act(() => show(<Page name="ห้อง" />));
  expect(host.textContent).toBe('ห้อง 0');
  expect(code.load).toHaveBeenCalledTimes(1);
});

it('a page that mounted while loading keeps its state once the code is in (it is not mounted again)', async () => {
  const code = held();
  const Page = lazyPage(code.load);
  await act(async () => show(<Page name="ห้อง" />));
  await code.arrive();
  await act(async () => host.querySelector('button')!.click());
  expect(host.textContent).toBe('ห้อง 1');
  await act(async () => show(<Page name="ห้องเดิม" />));
  expect(host.textContent).toBe('ห้องเดิม 1');
});

it('a failed import: preload resolves anyway, and the page throws to the nearest boundary', async () => {
  const Page = lazyPage<{ name: string }>(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
  await expect(Page.preload()).resolves.toBeUndefined();
  await inBoundary('a', <Page name="ห้อง" />);
  expect(host.textContent).toBe('failed');
});

it('a failed preload is not kept: the page asks for its code again when it renders', async () => {
  const load = flaky(1);
  const Page = lazyPage(load);
  await Page.preload();
  await act(async () => show(<Page name="ห้อง" />));
  expect(host.textContent).toBe('ห้อง');
  expect(load).toHaveBeenCalledTimes(2);
});

it("a page whose own render failed keeps showing the failure: React's re-render after it fetches nothing again", async () => {
  const load = flaky(1);
  const Page = lazyPage(load);
  await inBoundary('first', <Page name="ห้อง" />);
  expect(host.textContent).toBe('failed');
  await inBoundary('again', <Page name="ห้อง" />);
  expect(host.textContent).toBe('failed');
  expect(load).toHaveBeenCalledTimes(1);
});

describe('with the stale-chunk guard', () => {
  /** As Vite's preload helper does: a failed import fires `vite:preloadError` with the error, then rejects with that error. */
  const viaVite =
    <T,>(load: () => Promise<T>) =>
    () =>
      load().catch((err: unknown) => {
        const e = Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload: err });
        window.dispatchEvent(e);
        if (!e.defaultPrevented) throw err;
        return undefined as never;
      });
  /** The guard decides a moment after the event (a task later). */
  const decided = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
  let reload: ReturnType<typeof vi.fn>;
  let remove: () => void;
  beforeEach(() => {
    reload = vi.fn();
    const data = new Map<string, string>();
    const added: [string, EventListener][] = [];
    // The guard as index.html runs it, over this window's events; the app's hook is read from this window.
    const w = {
      sessionStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) },
      location: { href: 'https://chat.test/', reload },
      addEventListener: (type: string, fn: EventListener, capture?: boolean) => {
        added.push([type, fn]);
        window.addEventListener(type, fn, capture);
      },
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      get [SPECULATIVE_CHUNK_HOOK]() {
        return (window as unknown as Record<string, unknown>)[SPECULATIVE_CHUNK_HOOK];
      },
    };
    new Function('w', STALE_GUARD_BODY)(w);
    remove = () => {
      for (const [type, fn] of added) {
        window.removeEventListener(type, fn);
        window.removeEventListener(type, fn, true);
      }
    };
  });
  afterEach(() => remove());

  it('a chunk only fetched ahead of need (the idle prefetch) that fails does not reload; a page that then fails to open does, once', async () => {
    const Page = lazyPage(viaVite(flaky(5)));
    await Page.preload();
    await decided();
    expect(reload).not.toHaveBeenCalled();
    await inBoundary('a', <Page name="ห้อง" />);
    await decided();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe('failed');
  });

  it('a page opened while its prefetch is still on its way: that failure is the page\'s, and the guard reloads', async () => {
    let fail!: () => void;
    const Page = lazyPage(
      viaVite(
        () =>
          new Promise<ComponentType<{ name: string }>>((_, reject) => {
            fail = () => reject(new TypeError('Failed to fetch dynamically imported module'));
          }),
      ),
    );
    void Page.preload();
    await inBoundary('a', <Page name="ห้อง" />);
    expect(host.textContent).toBe('fallback');
    await act(async () => fail());
    await decided();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a page that fails while another, only prefetched, fails with it: still the page\'s', async () => {
    // Two pages of one chunk (the way-in screens): the one that renders decides.
    const shared = new TypeError('Failed to fetch dynamically imported module');
    let fail!: () => void;
    const chunk = viaVite(() => new Promise<ComponentType<{ name: string }>>((_, reject) => (fail = () => reject(shared))));
    const once = chunk();
    once.catch(() => {});
    const A = lazyPage(() => once);
    const B = lazyPage(() => once);
    void A.preload();
    await inBoundary('b', <B name="ห้อง" />);
    await act(async () => fail());
    await decided();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
