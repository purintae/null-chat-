import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Message, RoomSummary, ServerMsg } from '@/shared/protocol';
import type { Peer } from '@/shared/types';
import type { Nav } from '@/client/nav/NavProvider';
import type { Route } from '@/client/nav/routes';

/**
 * Cmd/Ctrl+K (desktop spec 7.2) in the real shell, over a fake session and API (the harness of
 * shortcutsNav.test.tsx) in a window the test sizes: from the room's composer and back (Review Focus 3),
 * at the phone's width, and not over another dialog.
 */
const fake = vi.hoisted(() => ({
  setActiveRoom: [] as (string | null)[],
  /** The activity list's load waits on this (a test holds it back); `seen` counts the seen marks sent. */
  activityGate: Promise.resolve(),
  /** The rooms list's load waits on this (a test holds it back). */
  roomsGate: Promise.resolve(),
  activityPage: { items: [] as unknown[], seenAt: 0, unseen: 0, hasMore: false },
  seen: 0,
  /** A third chat without messages joins the list. */
  extra: false,
  /** What api.sessions answers (my signed-in devices). */
  sessions: [] as { id: string; deviceLabel: string; lastSeenAt: number; current: boolean }[],
  session: {
    me: { id: 'me', username: 'jean-aaaaaa', profileName: 'Jean', isAdmin: false, hasPassword: true, avatarId: null },
    socket: { send: () => {}, sendChat: () => {}, resync: () => {}, setActiveRoom: (_id: string | null) => {} },
    status: 'open',
    subscribe: (_fn: (m: ServerMsg) => void) => () => {},
    subscribeSendFailed: () => () => {},
    setCursorSource: () => {},
    connectionFailed: false,
    reconnect: () => {},
    pendingAdd: null,
    clearPendingAdd: () => {},
    refreshMe: async () => {},
    passwordSet: () => {},
    logout: async () => true,
    logoutFailed: false,
  },
}));
fake.session.socket.setActiveRoom = (id) => void fake.setActiveRoom.push(id);
vi.mock('@/client/session', () => ({ useSession: () => fake.session }));

const peer = (userId: string, name: string, roomId: string): Peer => ({ userId, username: `${name.toLowerCase()}-aaaaaa`, profileName: name, avatarId: null, online: false, roomId });
const mint = peer('u2', 'Mint', 'r1');
const nok = peer('u3', 'Nok', 'r2');
const pim = peer('u4', 'Pim', 'r3');
const msg = (roomId: string, seq: number, senderId: string): Message => ({
  id: `${roomId}-m${seq}`, roomId, seq, senderId, type: 'text', text: `ข้อความ ${seq}`, entities: [], attachmentIds: [], attachments: [],
  replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: 1_000 + seq, editedAt: null, deletedAt: null,
});
const summary = (id: string, p: Peer, unread: number): RoomSummary => ({
  id, kind: 'direct', peer: p, lastCursor: 5, lastMessage: msg(id, 5, p.userId), unread, canSend: true, notify: 'all', blockedByMe: false,
  members: [{ userId: 'me', lastReadSeq: 5 - unread, lastDeliveredSeq: 5, canSend: true }, { userId: p.userId, lastReadSeq: 5, lastDeliveredSeq: 5, canSend: true }],
});
vi.mock('@/client/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/api')>()),
  api: {
    rooms: async () => {
      await fake.roomsGate;
      return [summary('r1', mint, 3), summary('r2', nok, 2), ...(fake.extra ? [{ ...summary('r3', pim, 0), lastMessage: null, lastCursor: 0 }] : [])];
    },
    history: async () => [],
    friends: async () => ({
      friends: [mint, nok].map((p) => ({ userId: p.userId, username: p.username, profileName: p.profileName, avatarId: null, online: false, roomId: p.roomId })),
      incoming: [],
      outgoing: [],
      blocked: [],
    }),
    activity: async () => {
      await fake.activityGate;
      return fake.activityPage;
    },
    activitySeen: async () => {
      fake.seen++;
      return null;
    },
    sessions: async () => fake.sessions,
  },
}));
// The picture these tests open is in no room: the real viewer closes by itself once its code is in, which can be
// before the key press.
vi.mock('@/client/components/Viewer', () => ({ Viewer: () => null }));
vi.mock('@/client/push/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/push/push')>()),
  // iPhone Safari outside the home-screen app: การแจ้งเตือน offers "ดูวิธีติดตั้ง", a page opened from a page.
  pushSupport: () => 'needs-install',
  isPushOn: async () => false,
  setBadge: () => {},
  closeRoomNotifications: async () => {},
}));

/** A matchMedia whose window width the test sets, firing `change` like a browser. Other queries never match. */
const win = { width: 1024, listeners: new Set<() => void>() };
function matchMedia(query: string): MediaQueryList {
  const min = /min-width:\s*(\d+)px/.exec(query)?.[1];
  return {
    media: query,
    get matches() {
      return min !== undefined && win.width >= Number(min);
    },
    addEventListener: (_: string, fn: () => void) => win.listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => win.listeners.delete(fn),
    addListener: () => {},
    removeListener: () => {},
  } as unknown as MediaQueryList;
}
async function resize(width: number) {
  win.width = width;
  await act(async () => {
    for (const fn of [...win.listeners]) fn();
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

async function mount(width: number, initial: Route = { name: 'tab', tab: 'chats' }) {
  win.width = width;
  const { AppShell } = await import('@/client/AppShell');
  const { useNav } = await import('@/client/nav/NavProvider');
  // main.tsx's navigator: the desktop rules in a wide window while the signed-in shell is on screen.
  const { LayoutNav } = await import('@/client/nav/LayoutNav');
  const { LocalContext } = await import('@/client/local/context');
  const { DraftStore } = await import('@/client/local/drafts');
  const { Room } = await import('@/client/pages');
  await Room.preload();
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
      <LayoutNav initial={initial}>
        <NavProbe />
        <LocalContext.Provider value={{ userId: 'me', db: null, drafts, hydrated: { states: {}, rooms: null }, close: () => {} }}>
          <AppShell />
        </LocalContext.Provider>
      </LayoutNav>,
    ),
  );
}

/** navigator.platform as the test sets it: a Mac (Cmd+K) unless a test says otherwise (R24). */
const platform = { value: 'MacIntel' };
beforeAll(() => {
  Object.defineProperty(navigator, 'platform', { configurable: true, get: () => platform.value });
});
afterAll(() => {
  delete (navigator as { platform?: string }).platform;
});

beforeEach(() => {
  platform.value = 'MacIntel';
  vi.stubGlobal('matchMedia', matchMedia);
  vi.stubGlobal('requestIdleCallback', () => 0);
  vi.stubGlobal('cancelIdleCallback', () => {});
  win.listeners.clear();
  fake.setActiveRoom.length = 0;
  fake.activityGate = Promise.resolve();
  fake.roomsGate = Promise.resolve();
  fake.activityPage = { items: [], seenAt: 0, unseen: 0, hasMore: false };
  fake.seen = 0;
  fake.extra = false;
  fake.sessions = [];
  history.replaceState(null, '', '/');
});
afterEach(async () => {
  await act(async () => root.unmount());
  closeDrafts();
  host.remove();
  vi.unstubAllGlobals();
});

const roomShown = () => nav.route.name === 'room' ? nav.route.roomId : null;

const input = () => document.querySelector<HTMLInputElement>('[role="combobox"]');
const composer = () => host.querySelector<HTMLTextAreaElement>('textarea');
const keyOn = (target: EventTarget, init: KeyboardEventInit) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};
const key = (init: KeyboardEventInit) => keyOn(window, init);
function type(area: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
  area.dispatchEvent(new Event('input', { bubbles: true }));
}

it('at 1024 px: Cmd+K from the composer with "ร่าง" typed, then Esc, leaves the room open, the draft in the field and the focus there', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  await act(async () => nav.push({ name: 'room', roomId: 'r1' }));
  await vi.waitFor(() => expect(composer()).not.toBeNull());
  await act(async () => type(composer()!, 'ร่าง'));
  await act(async () => composer()!.focus());
  expect(document.activeElement).toBe(composer());

  // The composer does not keep the key: it opens the switcher, and the browser does not get it.
  let e!: KeyboardEvent;
  await act(async () => void (e = keyOn(composer()!, { key: 'k', metaKey: true })));
  expect(e.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(input()).not.toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(input()));

  await act(async () => void keyOn(input()!, { key: 'Escape' }));
  await vi.waitFor(() => expect(input()).toBeNull());
  expect(roomShown()).toBe('r1');
  expect(composer()?.value).toBe('ร่าง');
  await vi.waitFor(() => expect(document.activeElement).toBe(composer()));
});

it('at 1024 px: Ctrl+K, ArrowDown and Enter opens the second chat in the main area', async () => {
  // Not a Mac: Ctrl+K is the key there (R24).
  platform.value = 'Win32';
  await mount(1024);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  await act(async () => void key({ key: 'k', ctrlKey: true }));
  await vi.waitFor(() => expect(input()).not.toBeNull());
  await act(async () => void keyOn(input()!, { key: 'ArrowDown' }));
  await act(async () => void keyOn(input()!, { key: 'Enter' }));
  await vi.waitFor(() => expect(roomShown()).toBe('r2'));
  expect(nav.tab).toBe('chats');
  await vi.waitFor(() => expect(input()).toBeNull());
});

it('at 393 px: Cmd+K opens the switcher and Enter opens the first chat; from that room another chat replaces it', async () => {
  await mount(393);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  await act(async () => void key({ key: 'k', metaKey: true }));
  await vi.waitFor(() => expect(input()).not.toBeNull());
  await act(async () => void keyOn(input()!, { key: 'Enter' }));
  await vi.waitFor(() => expect(roomShown()).toBe('r1'));
  expect(nav.depth).toBe(1);
  await vi.waitFor(() => expect(input()).toBeNull());

  // From a room on the phone, the chosen room takes its place: back still goes to the list.
  await act(async () => void key({ key: 'k', metaKey: true }));
  await vi.waitFor(() => expect(input()).not.toBeNull());
  await act(async () => void keyOn(input()!, { key: 'ArrowDown' }));
  await act(async () => void keyOn(input()!, { key: 'Enter' }));
  await vi.waitFor(() => expect(roomShown()).toBe('r2'));
  expect(nav.depth).toBe(1);
});

it('a second Cmd+K while the switcher is open opens no second one', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  await act(async () => void key({ key: 'k', metaKey: true }));
  await vi.waitFor(() => expect(input()).not.toBeNull());
  let e!: KeyboardEvent;
  await act(async () => void (e = keyOn(input()!, { key: 'k', metaKey: true })));
  expect(e.defaultPrevented).toBe(true);
  expect(document.querySelectorAll('[role="combobox"]')).toHaveLength(1);
});

it('Cmd+K does nothing while composing, behind the viewer or behind another dialog', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  let e!: KeyboardEvent;
  await act(async () => void (e = key({ key: 'k', metaKey: true, isComposing: true })));
  expect(e.defaultPrevented).toBe(false);
  await act(async () => nav.push({ name: 'viewer', roomId: 'r1', attachmentId: 'a1' }));
  await act(async () => void (e = key({ key: 'k', metaKey: true })));
  expect(e.defaultPrevented).toBe(false);
  await act(async () => nav.back());
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'alertdialog');
  document.body.append(dialog);
  await act(async () => void (e = key({ key: 'k', metaKey: true })));
  expect(e.defaultPrevented).toBe(false);
  dialog.remove();
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
  expect(input()).toBeNull();
});

it('on a Mac only Cmd+K opens it: Ctrl+K is left to the field (delete to the end of the line) (R24)', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  let e!: KeyboardEvent;
  await act(async () => void (e = key({ key: 'k', ctrlKey: true })));
  expect(e.defaultPrevented).toBe(false);
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
  expect(input()).toBeNull();
});

it('elsewhere only Ctrl+K opens it: Cmd (the Windows key) + K is left to the system (R24)', async () => {
  platform.value = 'Win32';
  await mount(1024);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  let e!: KeyboardEvent;
  await act(async () => void (e = key({ key: 'k', metaKey: true })));
  expect(e.defaultPrevented).toBe(false);
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
  expect(input()).toBeNull();
});
