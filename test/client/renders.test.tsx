import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { ActivityPage } from '@/shared/activity';
import type { Message, RoomSummary, ServerMsg } from '@/shared/protocol';
import type { Peer } from '@/shared/types';
import type { FriendLists, SessionInfo } from '@/client/api';
import type { LocalAccount } from '@/client/local/context';
import type { Nav } from '@/client/nav/NavProvider';

/**
 * The signed-in shell as App mounts it (the real RoomsProvider, ActivityProvider, ConfirmProvider,
 * Shell and tab roots), over a fake session (the test delivers its frames) and a fake API. The
 * friends, activity and more roots are each wrapped in a <Profiler> that counts their commits.
 */
const fake = vi.hoisted(() => {
  const listeners = new Set<(m: ServerMsg) => void>();
  const session = {
    me: { id: 'me', username: 'jean-aaaaaa', profileName: 'Jean', isAdmin: false, hasPassword: true, avatarId: null },
    socket: { send: () => {}, sendChat: () => {}, resync: () => {}, setActiveRoom: () => {} },
    status: 'open',
    subscribe: (fn: (m: ServerMsg) => void) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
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
  };
  return { listeners, session, renders: { friends: 0, activity: 0, more: 0 }, shell: 0 };
});
vi.mock('@/client/session', () => ({ useSession: () => fake.session }));

const apiMock = vi.hoisted(() => ({
  rooms: vi.fn<() => Promise<RoomSummary[]>>(),
  history: vi.fn<() => Promise<Message[]>>(async () => []),
  friends: vi.fn<() => Promise<FriendLists>>(),
  // One open friend request: its row (รับ / ปฏิเสธ / …) reads the rooms' actions, so they are in the measure too.
  activity: vi.fn<() => Promise<ActivityPage>>(async () => ({
    items: [
      {
        id: 'a1',
        kind: 'friend.request',
        createdAt: 500,
        actor: { userId: 'u4', username: 'ploy-aaaaaa', profileName: 'Ploy', avatarId: null, isFriend: false },
        refId: 'u4',
        data: {},
        resolution: null,
        resolvedAt: null,
      },
    ],
    seenAt: 1_000,
    unseen: 0,
    hasMore: false,
  })),
  activitySeen: vi.fn(async () => null),
  sessions: vi.fn<() => Promise<SessionInfo[]>>(async () => []),
}));
vi.mock('@/client/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/client/api')>()), api: apiMock }));
vi.mock('@/client/push/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/push/push')>()),
  pushSupport: () => 'unsupported',
  isPushOn: async () => false,
  setBadge: () => {},
  closeRoomNotifications: async () => {},
}));

/** The real root, inside a Profiler that counts every commit of anything under it. */
async function profiled(name: 'friends' | 'activity' | 'more', Root: () => ReactNode) {
  const { Profiler, createElement: h } = await import('react');
  return () => h(Profiler, { id: name, onRender: () => void fake.renders[name]++ }, h(Root));
}
vi.mock('@/client/screens/Friends', async (importOriginal) => ({ Friends: await profiled('friends', (await importOriginal<typeof import('@/client/screens/Friends')>()).Friends) }));
vi.mock('@/client/screens/Activity', async (importOriginal) => ({ Activity: await profiled('activity', (await importOriginal<typeof import('@/client/screens/Activity')>()).Activity) }));
vi.mock('@/client/screens/More', async (importOriginal) => ({ More: await profiled('more', (await importOriginal<typeof import('@/client/screens/More')>()).More) }));
// The tab bar is drawn by the shell itself on every render of it (its badges are a new object each time):
// its commits count the shell's (desktop final review F-I2).
vi.mock('@/client/ui/TabBar', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/client/ui/TabBar')>();
  const { Profiler, createElement: h } = await import('react');
  return { ...real, TabBar: (p: Parameters<typeof real.TabBar>[0]) => h(Profiler, { id: 'shell', onRender: () => void fake.shell++ }, h(real.TabBar, p)) };
});

const { AppShell } = await import('@/client/AppShell');
const { NavProvider, useNav } = await import('@/client/nav/NavProvider');
const { LocalContext } = await import('@/client/local/context');
const { DraftStore } = await import('@/client/local/drafts');
const { emptyRoom, loadInitial } = await import('@/client/store');

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

const peer = (userId: string, name: string, online = false): Peer => ({ userId, username: `${name.toLowerCase()}-aaaaaa`, profileName: name, avatarId: null, online, roomId: null });
const mint = peer('u2', 'Mint', true);
const nok = peer('u3', 'Nok');
const msg = (roomId: string, seq: number, senderId: string): Message => ({
  id: `${roomId}-m${seq}`, roomId, seq, senderId, type: 'text', text: `ข้อความ ${seq}`, entities: [], attachmentIds: [], attachments: [],
  replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: 1_000 + seq, editedAt: null, deletedAt: null,
});
const summary = (id: string, p: Peer, over: Partial<RoomSummary> = {}): RoomSummary => ({
  id, kind: 'direct', peer: p, lastCursor: 1, lastMessage: msg(id, 1, p.userId), unread: 0, canSend: true, notify: 'all', blockedByMe: false,
  members: [{ userId: 'me', lastReadSeq: 1, lastDeliveredSeq: 1, canSend: true }, { userId: p.userId, lastReadSeq: 1, lastDeliveredSeq: 1, canSend: true }],
  ...over,
});
/** Two rooms: r1 is loaded (read from this device's cache), r2 is in the list only. Neither is open. */
const listBefore = () => [summary('r1', mint), summary('r2', nok)];

let nav: Nav;
function NavProbe() {
  nav = useNav();
  return null;
}

let host: HTMLDivElement;
let root: Root;
let local: LocalAccount;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  fake.listeners.clear();
  Object.assign(fake.renders, { friends: 0, activity: 0, more: 0 });
  apiMock.rooms.mockReset().mockResolvedValue(listBefore());
  apiMock.friends.mockReset().mockResolvedValue({ friends: [{ ...mint, roomId: 'r1' }, { ...nok, roomId: 'r2' }], incoming: [], outgoing: [], blocked: [] });
  const r1 = { ...loadInitial(emptyRoom(), { cursor: 1, messages: [msg('r1', 1, 'u2')] }), members: { me: { lastReadSeq: 1, lastDeliveredSeq: 1 } } };
  local = { userId: 'me', db: null, drafts: new DraftStore(null), hydrated: { states: { r1 }, rooms: null }, close: () => {} };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <NavProvider initial={{ name: 'tab', tab: 'chats' }} wide={false}>
        <NavProbe />
        <LocalContext.Provider value={local}>
          <AppShell />
        </LocalContext.Provider>
      </NavProvider>,
    ),
  );
  // Every tab root opened once (each stays mounted, hidden, from then on): friends, activity, more.
  for (const tab of ['friends', 'activity', 'more'] as const) {
    await act(async () => nav.switchTab(tab));
  }
  // The activity root is in its own chunk; its friend request shows with its buttons.
  await vi.waitFor(() => expect(host.querySelector('button[aria-label="ตัวเลือกเพิ่มเติม Ploy"]')).not.toBeNull());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });
  expect(host.querySelector('[role="tab"][aria-label^="แชท"]')?.getAttribute('aria-label')).toBe('แชท');
  expect(fake.renders.friends).toBeGreaterThan(0);
  expect(fake.renders.activity).toBeGreaterThan(0);
  expect(fake.renders.more).toBeGreaterThan(0);
});
afterEach(async () => {
  await act(async () => root.unmount());
  local.drafts.close();
  host.remove();
  vi.useRealTimers();
});

/** Delivers one server frame as the socket does, then lets what it starts run out (timers, fetches). */
async function deliver(frame: ServerMsg): Promise<void> {
  await act(async () => {
    for (const fn of fake.listeners) fn(frame);
    await vi.advanceTimersByTimeAsync(1_000);
  });
}

const commits = () => ({ ...fake.renders });
const chatsTab = () => host.querySelector('[role="tab"][aria-label^="แชท"]')?.getAttribute('aria-label');

it('a new message in a loaded room that is not open re-renders none of the friends, activity and more roots', async () => {
  const before = commits();
  await deliver({ t: 'events', roomId: 'r1', events: [{ cursor: 2, kind: 'message.created', message: msg('r1', 2, 'u2') }] });
  // The frame reached the store: the chats tab counts the message.
  expect(chatsTab()).toBe('แชท, ใหม่ 1');
  expect(commits()).toEqual(before);
});

it('a new message in a room that is only in the list: the list is fetched again, and still none of the three re-renders', async () => {
  apiMock.rooms.mockResolvedValue([summary('r1', mint), summary('r2', nok, { lastCursor: 2, lastMessage: msg('r2', 2, 'u3'), unread: 1 })]);
  const fetched = apiMock.rooms.mock.calls.length;
  const before = commits();
  await deliver({ t: 'events', roomId: 'r2', events: [{ cursor: 2, kind: 'message.created', message: msg('r2', 2, 'u3') }] });
  expect(apiMock.rooms.mock.calls.length).toBe(fetched + 1);
  expect(chatsTab()).toBe('แชท, ใหม่ 1');
  expect(commits()).toEqual(before);
});

it('typing in a room that is not open re-renders neither the shell nor its tab bar', async () => {
  const before = fake.shell;
  // Only the room shows it (its subtitle); the store's data changes with it.
  await deliver({ t: 'typing', roomId: 'r1', userId: 'u2' });
  expect(fake.shell).toBe(before);
});

it('my own message from another device in a room that is not open re-renders neither the shell nor its tab bar', async () => {
  const before = fake.shell;
  await deliver({ t: 'events', roomId: 'r1', events: [{ cursor: 2, kind: 'message.created', message: msg('r1', 2, 'me') }] });
  expect(chatsTab()).toBe('แชท');
  expect(fake.shell).toBe(before);
});

it('a change they show still reaches them: someone coming online re-renders the friends root', async () => {
  const before = commits();
  await deliver({ t: 'online', userId: 'u3', online: true });
  expect(fake.renders.friends).toBeGreaterThan(before.friends);
});
