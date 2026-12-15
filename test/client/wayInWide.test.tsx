import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Boot } from '@/client/local/account';
import type { Nav } from '@/client/nav/NavProvider';
import type { Route } from '@/client/nav/routes';

/**
 * The way in on a wide window (desktop spec 8): the screens before sign-in stay as they were, so the
 * navigator keeps the phone's rules there (a page stacks, back returns to the screen under it) and
 * the bars keep their back button. The real App and main.tsx's LayoutNav at 1024 px, signed out.
 */
const mocks = vi.hoisted(() => ({ boot: vi.fn<() => Promise<Boot>>(), ios: false }));
vi.mock('@/client/local/account', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/client/local/account')>()), bootAccount: mocks.boot }));
// The waiting screen polls its request: it never answers here.
vi.mock('@/client/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/client/api')>()), api: { pollLogin: () => new Promise(() => {}) } }));
vi.mock('@/client/lib/platform', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/client/lib/platform')>();
  return { ...real, currentPlatform: () => ({ ios: mocks.ios, standalone: false, inApp: null }) };
});
vi.mock('@/client/AppShell', () => ({ AppShell: () => null }));

const win = { width: 1024 };
function matchMedia(query: string): MediaQueryList {
  const min = /min-width:\s*(\d+)px/.exec(query)?.[1];
  return {
    media: query,
    get matches() {
      return min !== undefined && win.width >= Number(min);
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  } as unknown as MediaQueryList;
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

let nav: Nav;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('matchMedia', matchMedia);
  localStorage.clear();
  sessionStorage.clear();
  mocks.boot.mockReset().mockResolvedValue({ state: 'out' });
  mocks.ios = false;
  history.replaceState(null, '', '/');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function start(initial: Route) {
  const { App } = await import('@/client/App');
  const { LayoutNav } = await import('@/client/nav/LayoutNav');
  const { useNav } = await import('@/client/nav/NavProvider');
  function Probe() {
    nav = useNav();
    return null;
  }
  await act(async () =>
    root.render(
      <LayoutNav initial={initial}>
        <Probe />
        <App />
      </LayoutNav>,
    ),
  );
}

const h1 = () => [...host.querySelectorAll('h1')].map((h) => h.textContent);
const backButton = () => host.querySelector<HTMLElement>('[aria-label="กลับ"]');

it('/signin, then the wait: back lands on /signin, not on the start', async () => {
  // A request being waited on, so the waiting screen stays.
  sessionStorage.setItem('nc.signin', JSON.stringify({ username: 'jean-aaaaaa', request: { requestId: 'q', pollSecret: 's', expiresAt: Date.now() + 600_000 } }));
  await start({ name: 'signin' });
  await vi.waitFor(() => expect(h1()).toContain('มีบัญชีอยู่แล้ว'));
  await act(async () => nav.push({ name: 'signinWait' }));
  expect(nav.route.name).toBe('signinWait');
  expect(nav.depth).toBe(2);
  await act(async () => nav.back());
  await vi.waitFor(() => expect(nav.route.name).toBe('signin'));
  expect(location.pathname).toBe('/signin');
  await vi.waitFor(() => expect(h1()).toContain('มีบัญชีอยู่แล้ว'));
});

it('/signin keeps the bar\'s back button on a wide window', async () => {
  await start({ name: 'signin' });
  await vi.waitFor(() => expect(h1()).toContain('มีบัญชีอยู่แล้ว'));
  expect(backButton()).not.toBeNull();
});

it('the install guide opened from sign-in is the "existing" one, and back returns to sign-in', async () => {
  await start({ name: 'signin' });
  await vi.waitFor(() => expect(h1()).toContain('มีบัญชีอยู่แล้ว'));
  await act(async () => nav.push({ name: 'install' }));
  await vi.waitFor(() => expect(host.textContent).toContain('แล้วกด "มีบัญชีอยู่แล้ว"'));
  expect(host.textContent).not.toContain('แล้วสมัครในนั้น');
  expect(nav.below?.name).toBe('signin');
  await act(async () => backButton()!.click());
  await vi.waitFor(() => expect(nav.route.name).toBe('signin'));
  expect(location.pathname).toBe('/signin');
});

it('/add/:username, then the install guide: back returns to the landing', async () => {
  mocks.ios = true;
  await start({ name: 'addLink', username: 'mint-aaaaaa' });
  await vi.waitFor(() => expect(h1()).toContain('แอดเพื่อนใน Null[Chat]'));
  const install = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('ติดตั้งแอปก่อน'));
  await act(async () => install!.click());
  expect(nav.route.name).toBe('install');
  expect(nav.below).toEqual({ name: 'addLink', username: 'mint-aaaaaa' });
  await vi.waitFor(() => expect(backButton()).not.toBeNull());
  await act(async () => backButton()!.click());
  await vi.waitFor(() => expect(nav.route).toEqual({ name: 'addLink', username: 'mint-aaaaaa' }));
  expect(location.pathname).toBe('/add/mint-aaaaaa');
  await vi.waitFor(() => expect(h1()).toContain('แอดเพื่อนใน Null[Chat]'));
});
