import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Message, RoomSummary, ServerMsg } from '@/shared/protocol';
import type { Peer } from '@/shared/types';
import type { Nav } from '@/client/nav/NavProvider';
import type { Route } from '@/client/nav/routes';

/**
 * Alt+Up and Alt+Down between chats (desktop spec 7.3) in the real shell, over a fake session and API
 * (the harness of wideShell.test.tsx) in a window the test sizes.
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

beforeEach(() => {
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
const keyOn = (target: EventTarget, init: KeyboardEventInit) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};
const key = (init: KeyboardEventInit) => keyOn(window, init);

it('at 1024 px Alt+ArrowDown opens the first chat, then the next', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  expect(roomShown()).toBeNull();
  let e!: KeyboardEvent;
  await act(async () => void (e = key({ key: 'ArrowDown', altKey: true })));
  expect(e.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(roomShown()).toBe('r1'));
  await act(async () => void key({ key: 'ArrowDown', altKey: true }));
  await vi.waitFor(() => expect(roomShown()).toBe('r2'));
  await act(async () => void key({ key: 'ArrowDown', altKey: true }));
  expect(roomShown()).toBe('r2');
  await act(async () => void key({ key: 'ArrowUp', altKey: true }));
  await vi.waitFor(() => expect(roomShown()).toBe('r1'));
});

it('at 393 px Alt+ArrowDown does nothing', async () => {
  await mount(393);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  let e!: KeyboardEvent;
  await act(async () => void (e = key({ key: 'ArrowDown', altKey: true })));
  expect(roomShown()).toBeNull();
  expect(e.defaultPrevented).toBe(false);
});

// Cmd/Ctrl+K opens the quick switcher now (Task 9): its shell tests are in quickSwitcherShell.test.tsx.
it('does not fire while composing', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  let e!: KeyboardEvent;
  await act(async () => void (e = key({ key: 'ArrowDown', altKey: true, isComposing: true })));
  expect(roomShown()).toBeNull();
  expect(e.defaultPrevented).toBe(false);
});

it('from another tab, Alt+ArrowDown opens the first chat and Alt+ArrowUp the last', async () => {
  await mount(1024, { name: 'tab', tab: 'friends' });
  await vi.waitFor(() => expect(nav.tab).toBe('friends'));
  await act(async () => void key({ key: 'ArrowDown', altKey: true }));
  await vi.waitFor(() => expect(roomShown()).toBe('r1'));
  expect(nav.tab).toBe('chats');
  await act(async () => nav.push({ name: 'tab', tab: 'more' }));
  await act(async () => void key({ key: 'ArrowUp', altKey: true }));
  await vi.waitFor(() => expect(roomShown()).toBe('r2'));
  expect(nav.tab).toBe('chats');
});

it('Alt+ArrowUp with no room opens the last chat, and from the first chat does nothing', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  await act(async () => void key({ key: 'ArrowUp', altKey: true }));
  await vi.waitFor(() => expect(roomShown()).toBe('r2'));
  await act(async () => void key({ key: 'ArrowUp', altKey: true }));
  await vi.waitFor(() => expect(roomShown()).toBe('r1'));
  await act(async () => void key({ key: 'ArrowUp', altKey: true }));
  expect(roomShown()).toBe('r1');
});

it('a chat with no messages sits last in the walk', async () => {
  fake.extra = true;
  await mount(1024);
  await vi.waitFor(() => expect(host.textContent).toContain('Pim'));
  const seen: (string | null)[] = [];
  for (let i = 0; i < 3; i++) {
    await act(async () => void key({ key: 'ArrowDown', altKey: true }));
    await vi.waitFor(() => expect(roomShown()).not.toBeNull());
    seen.push(roomShown());
  }
  expect(seen).toEqual(['r1', 'r2', 'r3']);
});

it('does nothing behind the viewer or an open dialog', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(host.textContent).toContain('Mint'));
  await act(async () => nav.push({ name: 'viewer', roomId: 'r1', attachmentId: 'a1' }));
  let e!: KeyboardEvent;
  await act(async () => void (e = key({ key: 'ArrowDown', altKey: true })));
  expect(nav.route.name).toBe('viewer');
  expect(e.defaultPrevented).toBe(false);
  await act(async () => nav.back());
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  document.body.append(dialog);
  await act(async () => void (e = key({ key: 'ArrowDown', altKey: true })));
  expect(roomShown()).toBeNull();
  expect(e.defaultPrevented).toBe(false);
  dialog.remove();
});

// R26: in a text field other than the room's composer, Alt+Up/Down stay the field's (Option+Down moves the caret on a Mac).
it('in the chats search field Alt+ArrowDown does nothing and is left to the field', async () => {
  await mount(1024);
  const search = await vi.waitFor(() => {
    const el = host.querySelector<HTMLInputElement>('input[type="search"]');
    expect(el).not.toBeNull();
    return el!;
  });
  search.focus();
  let e!: KeyboardEvent;
  await act(async () => void (e = keyOn(search, { key: 'ArrowDown', altKey: true })));
  expect(e.defaultPrevented).toBe(false);
  expect(roomShown()).toBeNull();
});

it('in a More page\'s field (the profile name) Alt+ArrowDown does nothing', async () => {
  await mount(1024, { name: 'more', page: 'profile' });
  const field = await vi.waitFor(() => {
    const el = host.querySelector<HTMLInputElement>('main input:not([type="file"])');
    expect(el).not.toBeNull();
    return el!;
  });
  field.focus();
  let e!: KeyboardEvent;
  await act(async () => void (e = keyOn(field, { key: 'ArrowUp', altKey: true })));
  expect(e.defaultPrevented).toBe(false);
  expect(nav.route).toEqual({ name: 'more', page: 'profile' });
});

it('from the room\'s composer Alt+ArrowDown still opens the next chat', async () => {
  await mount(1024, { name: 'room', roomId: 'r1' });
  const composer = await vi.waitFor(() => {
    const el = host.querySelector<HTMLTextAreaElement>('textarea#composer');
    expect(el).not.toBeNull();
    return el!;
  });
  composer.focus();
  let e!: KeyboardEvent;
  await act(async () => void (e = keyOn(composer, { key: 'ArrowDown', altKey: true })));
  expect(e.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(roomShown()).toBe('r2'));
});

// R23: an open menu is the top layer; the shortcuts stay silent under it.
it('with a menu open (the attach menu) Alt+ArrowDown does nothing', async () => {
  await mount(1024, { name: 'room', roomId: 'r1' });
  const attach = await vi.waitFor(() => {
    const el = host.querySelector<HTMLButtonElement>('button[aria-label="แนบไฟล์"]');
    expect(el).not.toBeNull();
    return el!;
  });
  await act(async () => {
    attach.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }));
    attach.click();
  });
  await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull());
  let e!: KeyboardEvent;
  await act(async () => void (e = key({ key: 'ArrowDown', altKey: true })));
  expect(e.defaultPrevented).toBe(false);
  expect(roomShown()).toBe('r1');
});
