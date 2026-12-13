import { act, Component, Suspense, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { lazyPage } from '@/client/lazyPage';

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
  class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
    state = { failed: false };
    static getDerivedStateFromError() {
      return { failed: true };
    }
    render() {
      return this.state.failed ? <p>failed</p> : this.props.children;
    }
  }
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await act(async () => root.render(<Boundary>{<Suspense fallback={<p>fallback</p>}><Page name="ห้อง" /></Suspense>}</Boundary>));
    expect(host.textContent).toBe('failed');
  } finally {
    quiet.mockRestore();
  }
});
