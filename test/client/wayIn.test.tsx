import { act, lazy, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Boot } from '@/client/local/account';
import { CREATED_KEY } from '@/client/lib/onboarding';
import { CURRENT_KEY } from '@/client/local/db';
import type { Route } from '@/client/nav/routes';
import { AuthFrame } from '@/client/ui/AuthScreen';

/**
 * The way-in screens are one lazy chunk (client/wayIn.ts). The test holds that chunk back (`gate`) or
 * fails it, and counts when it is asked for. Each App test loads the app's modules afresh (and mocks
 * the chunk again), so the chunk is asked for anew.
 */
const chunk = { requested: 0, fail: false, gate: Promise.resolve(), open: () => {}, loading: null as Promise<unknown> | null };
function holdChunk() {
  chunk.requested = 0;
  chunk.fail = false;
  chunk.loading = null;
  chunk.gate = new Promise<void>((resolve) => (chunk.open = resolve));
}
function mockChunk() {
  vi.doMock('@/client/screens/wayIn', (importOriginal) => {
    chunk.requested++;
    chunk.loading = (async () => {
      await chunk.gate;
      if (chunk.fail) throw new TypeError('Failed to fetch dynamically imported module');
      return importOriginal();
    })();
    return chunk.loading as Promise<Record<string, unknown>>;
  });
}

const mocks = vi.hoisted(() => ({ boot: vi.fn<() => Promise<Boot>>() }));
vi.mock('@/client/local/account', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/client/local/account')>()), bootAccount: mocks.boot }));
// The signed-in tree is not under test here.
vi.mock('@/client/session', () => ({ SessionProvider: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/client/AppShell', () => ({ AppShell: () => null }));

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
  localStorage.clear();
  sessionStorage.clear();
  holdChunk();
  mocks.boot.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  // A chunk still on its way lands before the next test loads the app afresh.
  chunk.open();
  await chunk.loading?.catch(() => {});
  await act(async () => root.unmount());
  host.remove();
});

/** Settles what is ready (promises, the chunk once open) without waiting on anything held back. */
const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const status = () => host.querySelector('[role="status"]')?.textContent ?? null;

describe('App: when the way in (or the page opened) loads', () => {
  let roomRequested = false;
  let passwordRequested = false;
  async function start(initial: Route = { name: 'tab', tab: 'chats' }) {
    vi.resetModules();
    mockChunk();
    roomRequested = false;
    passwordRequested = false;
    vi.doMock('@/client/screens/Room', async (importOriginal) => {
      roomRequested = true;
      return importOriginal();
    });
    vi.doMock('@/client/screens/more/Password', async (importOriginal) => {
      passwordRequested = true;
      return importOriginal();
    });
    const { App } = await import('@/client/App');
    const { NavProvider } = await import('@/client/nav/NavProvider');
    await act(async () =>
      root.render(
        <NavProvider initial={initial}>
          <App />
        </NavProvider>,
      ),
    );
    await settle();
  }
  let answer: (boot: Boot) => void;
  let fail: (err: unknown) => void;
  beforeEach(() => {
    mocks.boot.mockImplementation(() => new Promise<Boot>((resolve, reject) => ((answer = resolve), (fail = reject))));
  });

  it('opened on a room (a notification) with an account on record: the room\'s code is asked for before /api/me answers', async () => {
    localStorage.setItem(CURRENT_KEY, 'u1');
    await start({ name: 'room', roomId: 'r1' });
    expect(mocks.boot).toHaveBeenCalledTimes(1);
    expect(roomRequested).toBe(true);
    expect(chunk.requested).toBe(0);
  });

  it('signed in right after signing up ("ได้ username"): its password page is fetched before it is asked for', async () => {
    localStorage.setItem(CURRENT_KEY, 'u1');
    sessionStorage.setItem(CREATED_KEY, JSON.stringify({ addUsername: null }));
    await start();
    expect(passwordRequested).toBe(false);
    const me = { id: 'u1', username: 'jean-aaaaaa', profileName: 'Jean', isAdmin: false, hasPassword: false, avatarId: null };
    const { accountWithoutCache } = await import('@/client/local/account');
    await act(async () => answer({ state: 'in', me, local: accountWithoutCache('u1'), offline: false }));
    await settle();
    expect(passwordRequested).toBe(true);
  });

  it('opened on the chats list: no page chunk at start-up', async () => {
    localStorage.setItem(CURRENT_KEY, 'u1');
    await start();
    expect(roomRequested).toBe(false);
  });

  it('a device with no account on record asks for it at start-up, before /api/me answers', async () => {
    await start();
    expect(mocks.boot).toHaveBeenCalledTimes(1);
    expect(chunk.requested).toBe(1);
    expect(status()).toBe('กำลังโหลด…');
  });

  it('with an account on record it waits for the start; signed out, the start\'s "กำลังโหลด…" stays until sign-up is in', async () => {
    localStorage.setItem(CURRENT_KEY, 'u1');
    await start();
    expect(chunk.requested).toBe(0);
    await act(async () => answer({ state: 'out' }));
    await settle();
    expect(chunk.requested).toBe(1);
    // Never a blank screen while the chunk is on its way.
    expect(status()).toBe('กำลังโหลด…');
    expect(host.querySelector('#profile-name')).toBeNull();
    await act(async () => chunk.open());
    await vi.waitFor(() => expect(host.querySelector('#profile-name')).not.toBeNull());
    expect(status()).toBeNull();
  });

  it.each([
    ['offline with nothing cached', () => answer({ state: 'error' })],
    ['anything unexpected', () => fail(new Error('unexpected'))],
  ])('a start that cannot connect (%s) asks for it too: "เชื่อมต่อไม่ได้" needs no chunk, its retry may end signed out', async (_, cannotConnect) => {
    localStorage.setItem(CURRENT_KEY, 'u1');
    await start();
    await act(async () => cannotConnect());
    await settle();
    expect(chunk.requested).toBe(1);
    expect(host.querySelector('h1')?.textContent).toBe('เชื่อมต่อไม่ได้');
  });

  it('a way-in chunk that cannot load reads "เชื่อมต่อไม่ได้" with ลองใหม่, not a blank screen', async () => {
    chunk.fail = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await start();
      await act(async () => answer({ state: 'out' }));
      await act(async () => chunk.open());
      await vi.waitFor(() => expect(host.querySelector('h1')?.textContent).toBe('เชื่อมต่อไม่ได้'));
      expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'ลองใหม่')).toBe(true);
    } finally {
      quiet.mockRestore();
    }
  });
});

describe('AuthFrame: a way-in screen still loading', () => {
  /** A screen whose code arrives when the test says so. */
  function held(title: string) {
    let arrive!: () => void;
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    const Screen = lazy(async () => {
      await arrived;
      return { default: () => <h1>{title}</h1> };
    });
    return { Screen, arrive: () => act(async () => arrive()) };
  }
  const focusedTitle = () => (document.activeElement instanceof HTMLHeadingElement ? document.activeElement.textContent : null);

  it('the screen right after signing up (it takes the focus): "กำลังโหลด…" first, then its own title has the focus', async () => {
    const created = held('บัญชีของคุณพร้อมแล้ว');
    await act(async () =>
      root.render(
        <AuthFrame screenKey="created" focusFirst>
          <created.Screen />
        </AuthFrame>,
      ),
    );
    expect(status()).toBe('กำลังโหลด…');
    expect(focusedTitle()).toBeNull();
    await created.arrive();
    expect(status()).toBeNull();
    expect(focusedTitle()).toBe('บัญชีของคุณพร้อมแล้ว');
  });

  it('a new screen in a frame already shown: its title takes the focus once it is in, not before', async () => {
    const show = (key: string, screen: ReactNode) => act(async () => root.render(<AuthFrame screenKey={key}>{screen}</AuthFrame>));
    await show('start', <h1>Null[Chat]</h1>);
    // The first screen of a frame takes no focus (a page load moves nothing).
    expect(focusedTitle()).toBeNull();
    const signin = held('มีบัญชีอยู่แล้ว');
    await show('signin', <signin.Screen />);
    expect(status()).toBe('กำลังโหลด…');
    expect(focusedTitle()).toBeNull();
    await signin.arrive();
    expect(focusedTitle()).toBe('มีบัญชีอยู่แล้ว');
  });
});
