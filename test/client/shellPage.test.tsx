import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { ServerMsg } from '@/shared/protocol';
import type { Nav } from '@/client/nav/NavProvider';

/**
 * A page of the signed-in shell whose code is in a lazy chunk: the install guide, which is in the
 * way-in chunk (client/wayIn.ts). The real shell over a fake session and API; the test holds the
 * chunk back or fails it. Each test loads the app's modules afresh, so the chunk is asked for anew.
 */
const fake = vi.hoisted(() => ({
  session: {
    me: { id: 'me', username: 'jean-aaaaaa', profileName: 'Jean', isAdmin: false, hasPassword: true, avatarId: null },
    socket: { send: () => {}, sendChat: () => {}, resync: () => {}, setActiveRoom: () => {} },
    status: 'open',
    subscribe: (_fn: (m: ServerMsg) => void) => () => {},
    subscribeSendFailed: () => () => {},
    setCursorSource: () => {},
    connectionFailed: false,
    reconnect: () => {},
    pendingAdd: null,
    clearPendingAdd: () => {},
    refreshMe: async () => {},
    logout: async () => true,
    logoutFailed: false,
  },
}));
vi.mock('@/client/session', () => ({ useSession: () => fake.session }));
vi.mock('@/client/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/api')>()),
  api: {
    rooms: async () => [],
    friends: async () => ({ friends: [], incoming: [], outgoing: [], blocked: [] }),
    activity: async () => ({ items: [], seenAt: 0, unseen: 0, hasMore: false }),
    activitySeen: async () => null,
    sessions: async () => [],
  },
}));
vi.mock('@/client/push/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/push/push')>()),
  pushSupport: () => 'unsupported',
  isPushOn: async () => false,
  setBadge: () => {},
  closeRoomNotifications: async () => {},
}));

const chunk = { fail: false, gate: Promise.resolve(), open: () => {}, loading: null as Promise<unknown> | null };
function mockChunk() {
  vi.doMock('@/client/screens/wayIn', (importOriginal) => {
    chunk.loading = (async () => {
      await chunk.gate;
      if (chunk.fail) throw new TypeError('Failed to fetch dynamically imported module');
      return importOriginal();
    })();
    return chunk.loading as Promise<Record<string, unknown>>;
  });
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
let closeDrafts: () => void;
beforeEach(async () => {
  chunk.fail = false;
  chunk.loading = null;
  chunk.gate = new Promise<void>((resolve) => (chunk.open = resolve));
  vi.resetModules();
  mockChunk();
  const { AppShell } = await import('@/client/AppShell');
  const { NavProvider, useNav } = await import('@/client/nav/NavProvider');
  const { LocalContext } = await import('@/client/local/context');
  const { DraftStore } = await import('@/client/local/drafts');
  const drafts = new DraftStore(null);
  closeDrafts = () => drafts.close();
  function NavProbe() {
    nav = useNav();
    return null;
  }
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <NavProvider initial={{ name: 'tab', tab: 'more' }}>
        <NavProbe />
        <LocalContext.Provider value={{ userId: 'me', db: null, drafts, hydrated: { states: {}, rooms: null }, close: () => {} }}>
          <AppShell />
        </LocalContext.Provider>
      </NavProvider>,
    ),
  );
});
afterEach(async () => {
  chunk.open();
  await chunk.loading?.catch(() => {});
  await act(async () => root.unmount());
  closeDrafts();
  host.remove();
});

const page = () => host.querySelector<HTMLElement>('.nav-page');
const focusedTitle = () => (document.activeElement instanceof HTMLHeadingElement ? document.activeElement.textContent : null);

it('a page in the start bundle focuses its title at once, as before', async () => {
  await act(async () => nav.push({ name: 'more', page: 'devices' }));
  expect(focusedTitle()).toBe('อุปกรณ์');
});

it('the install guide: its bar and "กำลังโหลด…" until its code is in, then its own title has the focus', async () => {
  await act(async () => nav.push({ name: 'install' }));
  expect(page()?.querySelector('[role="status"]')?.textContent).toBe('กำลังโหลด…');
  expect(page()?.querySelector('button[aria-label="กลับ"]')).not.toBeNull();
  expect(focusedTitle()).toBeNull();
  await act(async () => chunk.open());
  await vi.waitFor(() => expect(focusedTitle()).toContain('ติดตั้ง Null[Chat]'));
  expect(page()?.querySelector('[role="status"]')).toBeNull();
});

it('a page whose code cannot load: "โหลดไม่สำเร็จ" with ลองใหม่ and a way back, and the shell stays', async () => {
  chunk.fail = true;
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await act(async () => nav.push({ name: 'install' }));
    await act(async () => chunk.open());
    await vi.waitFor(() => expect(page()?.querySelector('h2')?.textContent).toBe('โหลดไม่สำเร็จ'));
    expect([...page()!.querySelectorAll('button')].some((b) => b.textContent === 'ลองใหม่')).toBe(true);
    expect(page()?.querySelector('button[aria-label="กลับ"]')).not.toBeNull();
    // The more tab's root is still there under the page.
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect([...host.querySelectorAll('h1')].some((h) => h.textContent === 'เพิ่มเติม')).toBe(true);
  } finally {
    quiet.mockRestore();
  }
});
