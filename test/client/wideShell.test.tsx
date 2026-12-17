import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Message, RoomSummary, ServerMsg } from '@/shared/protocol';
import type { Peer } from '@/shared/types';
import type { Nav } from '@/client/nav/NavProvider';
import type { Route } from '@/client/nav/routes';

/**
 * The desktop frame (desktop spec 5–6): the real shell over a fake session and API, in a window the
 * test sizes. At 1024 px the rail, the tab's list and the main area sit side by side; at 393 px the
 * phone shell is back, and crossing the edge keeps the open room and its draft.
 */
const fake = vi.hoisted(() => ({
  requestFriend: vi.fn(async (_username: string) => ({})),
  setActiveRoom: [] as (string | null)[],
  /** The activity list's load waits on this (a test holds it back); `seen` counts the seen marks sent. */
  activityGate: Promise.resolve(),
  /** The rooms list's load waits on this (a test holds it back). */
  roomsGate: Promise.resolve(),
  roomsResult: 'ready' as 'ready' | 'empty' | 'error',
  activityPage: { items: [] as unknown[], seenAt: 0, unseen: 0, hasMore: false },
  seen: 0,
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
      if (fake.roomsResult === 'error') throw new TypeError('offline');
      if (fake.roomsResult === 'empty') return [];
      return [summary('r1', mint, 3), summary('r2', nok, 2)];
    },
    history: async () => [],
    requestFriend: fake.requestFriend,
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
  fake.roomsResult = 'ready';
  fake.activityPage = { items: [], seenAt: 0, unseen: 0, hasMore: false };
  fake.requestFriend.mockReset();
  fake.seen = 0;
  fake.sessions = [];
  history.replaceState(null, '', '/');
});
afterEach(async () => {
  await act(async () => root.unmount());
  closeDrafts();
  host.remove();
  vi.unstubAllGlobals();
});

const rail = () => host.querySelector<HTMLElement>('nav[aria-label="แท็บหลัก"]');
const railButton = (label: string) => [...(rail()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.getAttribute('aria-label')?.split(',')[0] === label);
/** The visible part of the shell (hidden tab roots left out). */
const shown = (el: Element | null) => !!el && !el.closest('[hidden]');
/** A visible button outside the rail whose label (or text) starts with `label`: a list row, or a page's button. */
const row = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => shown(b) && !rail()?.contains(b) && (b.getAttribute('aria-label') ?? b.textContent ?? '').startsWith(label));
const text = (t: string) => [...host.querySelectorAll<HTMLElement>('p, h1, h2, span')].some((el) => shown(el) && el.textContent === t);
const composer = () => host.querySelector<HTMLTextAreaElement>('textarea');
const click = (el: HTMLElement | undefined | null) => act(async () => el!.click());
function type(area: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
  area.dispatchEvent(new Event('input', { bubbles: true }));
}

it('at 1024 px: the rail with the four tabs, the chats list and the empty main area', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(row('Mint')).toBeDefined());
  expect(rail()).not.toBeNull();
  for (const label of ['เพื่อน', 'แชท', 'การแจ้งเตือน', 'เพิ่มเติม']) expect(railButton(label)).toBeDefined();
  expect(text('เลือกแชทเพื่อเริ่มคุย')).toBe(true);
  // No phone tab bar.
  expect(host.querySelector('[role="tablist"]')).toBeNull();
});

it.each([393, 1024])('New Chat counts the filtered friends at %i px and restores the total on clear', async (width) => {
  await (await import('@/client/pages')).FriendPicker.preload();
  await mount(width, { name: 'newChat' });
  await vi.waitFor(() => expect(text('เพื่อน 2 คน')).toBe(true));
  const search = host.querySelector<HTMLInputElement>('input[aria-label="ค้นหาเพื่อน"]')!;
  const query = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, value);
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await query('   ');
  expect(text('เพื่อน 2 คน')).toBe(true);
  await query('@mint');
  expect(text('พบ 1 จาก 2 คน')).toBe(true);
  await query('aaaaaa');
  expect(text('พบ 2 จาก 2 คน')).toBe(true);
  await query('missing');
  expect(text('ไม่พบเพื่อนที่ตรงกับคำค้นหา')).toBe(true);
  expect(text('พบ 0 จาก 2 คน')).toBe(true);
  await click(row('ล้างคำค้นหา'));
  expect(text('เพื่อน 2 คน')).toBe(true);
});

it('Chats filters by @username and invite link without searching message previews', async () => {
  await mount(393);
  await vi.waitFor(() => expect(row('Mint')).toBeDefined());
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  const query = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, value);
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await query('  @MINT-AAA ');
  expect(row('Mint')).toBeDefined();
  expect(row('Nok')).toBeUndefined();
  await query('https://example.test/add/nok-aaaaaa?from=test');
  expect(row('Nok')).toBeDefined();
  expect(row('Mint')).toBeUndefined();
  await query('ข้อความ 5');
  expect(text('ไม่พบแชทที่ตรงกับคำค้นหา')).toBe(true);
  await query('');
  expect(row('Mint')).toBeDefined();
  expect(row('Nok')).toBeDefined();
});

it('desktop waits for the list before suggesting how to start the first chat', async () => {
  let release!: () => void;
  fake.roomsGate = new Promise<void>((resolve) => (release = resolve));
  fake.roomsResult = 'empty';
  await mount(1024);
  const hint = 'แชร์ลิงก์หรือเพิ่มเพื่อนทางซ้ายเพื่อเริ่มคุย';
  expect(text(hint)).toBe(false);
  expect(text('เลือกแชทเพื่อเริ่มคุย')).toBe(false);
  await act(async () => release());
  await vi.waitFor(() => expect(text(hint)).toBe(true));
  expect(row('แชร์ลิงก์ของฉัน')).toBeDefined();
  expect(row('เพิ่มด้วย username')).toBeDefined();
  expect(text('เลือกแชทเพื่อเริ่มคุย')).toBe(false);
  await resize(393);
  expect(text(hint)).toBe(false);
});

it('a failed room list shows neither hint until retry succeeds', async () => {
  fake.roomsResult = 'error';
  await mount(1024);
  await vi.waitFor(() => expect(row('ลองใหม่')).toBeDefined());
  expect(text('แชร์ลิงก์หรือเพิ่มเพื่อนทางซ้ายเพื่อเริ่มคุย')).toBe(false);
  expect(text('เลือกแชทเพื่อเริ่มคุย')).toBe(false);
  fake.roomsResult = 'ready';
  await click(row('ลองใหม่'));
  await vi.waitFor(() => expect(text('เลือกแชทเพื่อเริ่มคุย')).toBe(true));
});

it('the total unread count is on the rail\'s แชท button', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(railButton('แชท')?.getAttribute('aria-label')).toBe('แชท, ใหม่ 5'));
  expect(railButton('แชท')?.textContent).toContain('5');
});

it('a click on Mint\'s row opens the room in the main area beside the list, and marks the row', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(row('Mint')).toBeDefined());
  await click(row('Mint'));
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  await vi.waitFor(() => expect(composer()).not.toBeNull());
  // The list is still on screen, Mint's row marked as the open page and Nok's not.
  expect(row('Mint')?.getAttribute('aria-current')).toBe('page');
  expect(row('Mint')?.classList.contains('bg-chip')).toBe(true);
  expect(row('Nok')?.classList.contains('bg-chip')).toBe(false);
  expect(row('Nok')?.hasAttribute('aria-current')).toBe(false);
  expect(text('เลือกแชทเพื่อเริ่มคุย')).toBe(false);
  // Another row swaps the room in place: one page, no stack.
  await click(row('Nok'));
  expect(nav.route).toEqual({ name: 'room', roomId: 'r2' });
  expect(nav.depth).toBe(1);
  expect(row('Nok')?.getAttribute('aria-current')).toBe('page');
  expect(row('Mint')?.hasAttribute('aria-current')).toBe(false);
});

it('the rail\'s เพื่อน while a room is open: the friends list, its empty main area, and the room is off screen', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(row('Mint')).toBeDefined());
  await click(row('Mint'));
  await vi.waitFor(() => expect(fake.setActiveRoom.at(-1)).toBe('r1'));
  await click(railButton('เพื่อน'));
  expect(nav.tab).toBe('friends');
  expect(nav.depth).toBe(0);
  expect(text('เลือกเพื่อนเพื่อดูโปรไฟล์')).toBe(true);
  expect(composer()).toBeNull();
  // Review Focus 2: the room left "the room on screen", so pushes and unread counts are right.
  expect(fake.setActiveRoom.at(-1)).toBeNull();
  // A friend's row opens their page beside the list, marked.
  await vi.waitFor(() => expect(row('Mint')).toBeDefined());
  await click(row('Mint'));
  expect(nav.route).toEqual({ name: 'friend', userId: 'u2' });
  expect(row('Mint')?.getAttribute('aria-current')).toBe('page');
});

it('the more menu marks the row of the page open beside it', async () => {
  await mount(1024);
  await click(railButton('เพิ่มเติม'));
  expect(text('เลือกเมนูทางซ้าย')).toBe(true);
  await click(row('อุปกรณ์'));
  expect(nav.route).toEqual({ name: 'more', page: 'devices' });
  expect(row('อุปกรณ์')?.getAttribute('aria-current')).toBe('page');
  expect(row('อุปกรณ์')?.classList.contains('bg-chip')).toBe(true);
  expect(row('รหัสผ่าน')?.classList.contains('bg-chip')).toBe(false);
  expect(row('รหัสผ่าน')?.hasAttribute('aria-current')).toBe(false);
  await click(row('ติดตั้งบนหน้าจอโฮม'));
  expect(nav.route).toEqual({ name: 'install' });
  expect(row('ติดตั้งบนหน้าจอโฮม')?.getAttribute('aria-current')).toBe('page');
  expect(row('อุปกรณ์')?.hasAttribute('aria-current')).toBe(false);
});

it('a page opened from inside the open page stacks over it, with a way back to it', async () => {
  await mount(1024);
  await click(railButton('เพิ่มเติม'));
  await click(row('การแจ้งเตือน'));
  await vi.waitFor(() => expect(row('ดูวิธีติดตั้ง')).toBeDefined());
  await click(row('ดูวิธีติดตั้ง'));
  expect(nav.route).toEqual({ name: 'install' });
  expect(nav.depth).toBe(2);
  // The more menu still marks the page the stack started from.
  expect(row('การแจ้งเตือน')?.getAttribute('aria-current')).toBe('page');
  await vi.waitFor(() => expect(host.querySelector('.nav-page h1')?.textContent).toContain('ติดตั้ง Null[Chat]'));
  const back = host.querySelector<HTMLButtonElement>('.nav-page button[aria-label="กลับ"]');
  expect(back).not.toBeNull();
});

it('crossing 800 px with a draft typed: the room stays open and the draft stays in the field, both ways', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(row('Mint')).toBeDefined());
  await click(row('Mint'));
  await vi.waitFor(() => expect(composer()).not.toBeNull());
  await act(async () => type(composer()!, 'สวัสดี'));
  expect(composer()!.value).toBe('สวัสดี');

  await resize(393);
  expect(rail()).toBeNull();
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  await vi.waitFor(() => expect(composer()?.value).toBe('สวัสดี'));

  await resize(1024);
  expect(rail()).not.toBeNull();
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  await vi.waitFor(() => expect(composer()?.value).toBe('สวัสดี'));
  expect(row('Mint')?.getAttribute('aria-current')).toBe('page');
});

it('at 393 px: the phone shell as before, the tab bar and no rail; rows are never marked', async () => {
  await mount(393);
  await vi.waitFor(() => expect(row('Mint')).toBeDefined());
  expect(rail()).toBeNull();
  expect(host.querySelector('[role="tablist"]')).not.toBeNull();
  expect(text('เลือกแชทเพื่อเริ่มคุย')).toBe(false);
  expect(host.querySelector('.app-shell')).not.toBeNull();
  await click(row('Mint'));
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  // The list is covered by the page on the phone, and nothing is marked.
  expect(host.querySelector('[aria-current="page"]')).toBeNull();
});

it('the rail: one tab stop, and the arrows move the focus without leaving the open page', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(row('Mint')).toBeDefined());
  await click(row('Mint'));
  const tabStops = [...rail()!.querySelectorAll('button')].filter((b) => b.tabIndex === 0).map((b) => b.getAttribute('aria-label')?.split(',')[0]);
  expect(tabStops).toEqual(['แชท', 'โปรไฟล์ของฉัน']);
  expect(railButton('แชท')?.getAttribute('aria-current')).toBe('true');
  railButton('แชท')!.focus();
  await act(async () => railButton('แชท')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
  expect(document.activeElement).toBe(railButton('การแจ้งเตือน'));
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
});

it('my avatar on the rail, from the chats tab with a room open: เพิ่มเติม › โปรไฟล์, and one back gives the more menu (R12)', async () => {
  await mount(1024);
  await vi.waitFor(() => expect(row('Mint')).toBeDefined());
  await click(row('Mint'));
  await vi.waitFor(() => expect(composer()).not.toBeNull());
  await click(rail()!.querySelector<HTMLButtonElement>('button[aria-label="โปรไฟล์ของฉัน"]'));
  await vi.waitFor(() => expect(nav.route).toEqual({ name: 'more', page: 'profile' }));
  expect(nav.tab).toBe('more');
  expect(nav.depth).toBe(1);
  expect(railButton('เพิ่มเติม')?.getAttribute('aria-current')).toBe('true');
  expect(composer()).toBeNull();
  // The profile in the main area, the more menu beside it with my card marked.
  await vi.waitFor(() => expect(host.querySelector('main .nav-page h1')?.textContent).toBe('โปรไฟล์'));
  expect(row('อุปกรณ์')).toBeDefined();
  expect(host.querySelector('[aria-current="page"]')?.textContent).toContain('Jean');
  // History: '/', '/more', '/more/profile'.
  await vi.waitFor(() => expect(location.pathname).toBe('/more/profile'));
  await act(async () => nav.back());
  await vi.waitFor(() => expect(nav.depth).toBe(0));
  expect(nav.tab).toBe('more');
  expect(text('เลือกเมนูทางซ้าย')).toBe(true);
});

/** A friend request newer than the seen marker. */
const ploy = {
  id: 'a1',
  kind: 'friend.request',
  createdAt: 1_000,
  actor: { userId: 'u9', username: 'ploy-aaaaaa', profileName: 'Ploy', avatarId: null, isFriend: false },
  refId: 'u9',
  data: {},
  resolution: null,
  resolvedAt: null,
};

it('desktop: the activity list marks itself seen while a page is open beside it (R13)', async () => {
  let release = () => {};
  fake.activityGate = new Promise<void>((resolve) => (release = resolve));
  fake.activityPage = { items: [ploy], seenAt: 0, unseen: 1, hasMore: false };
  await mount(1024, { name: 'tab', tab: 'activity' });
  // A page opened beside the list before the list is in.
  await act(async () => nav.push({ name: 'more', page: 'devices' }));
  expect(nav.tab).toBe('activity');
  expect(nav.depth).toBe(1);
  await act(async () => release());
  await vi.waitFor(() => expect(fake.seen).toBe(1));
});

it('phone: the activity list covered by a page does not mark itself seen (as before)', async () => {
  let release = () => {};
  fake.activityGate = new Promise<void>((resolve) => (release = resolve));
  fake.activityPage = { items: [ploy], seenAt: 0, unseen: 1, hasMore: false };
  await mount(393, { name: 'tab', tab: 'activity' });
  await act(async () => nav.push({ name: 'more', page: 'devices' }));
  expect(nav.depth).toBe(1);
  await act(async () => release());
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
  expect(fake.seen).toBe(0);
  await act(async () => nav.back());
  await vi.waitFor(() => expect(fake.seen).toBe(1));
});

it('desktop: the more menu\'s counts load again when the page beside it changes or closes', async () => {
  const device = (id: string, current = false) => ({ id, deviceLabel: `Mac ${id}`, lastSeenAt: Date.now(), current });
  fake.sessions = [device('a', true), device('b'), device('c')];
  await mount(1024, { name: 'tab', tab: 'more' });
  const devicesRow = () => row('อุปกรณ์')?.textContent;
  await vi.waitFor(() => expect(devicesRow()).toContain('3 เครื่อง'));
  await click(row('อุปกรณ์'));
  expect(nav.route).toEqual({ name: 'more', page: 'devices' });
  // A device signed out on the devices page; the menu beside it shows it once that page goes.
  fake.sessions = [device('a', true), device('b')];
  await click(row('บัญชีที่บล็อก'));
  expect(nav.route).toEqual({ name: 'more', page: 'blocked' });
  await vi.waitFor(() => expect(devicesRow()).toContain('2 เครื่อง'));
  fake.sessions = [device('a', true)];
  await act(async () => nav.back());
  await vi.waitFor(() => expect(nav.depth).toBe(0));
  await vi.waitFor(() => expect(devicesRow()).toContain('1 เครื่อง'));
});

it('at 1024 px a room still loading already has its 64 px header, and it stays when the room arrives', async () => {
  let release!: () => void;
  fake.roomsGate = new Promise<void>((r) => (release = r));
  await mount(1024, { name: 'room', roomId: 'r1' });
  const bar = () => host.querySelector<HTMLElement>('header.h-\\[64px\\]');
  await vi.waitFor(() => expect(composer() ?? bar()).not.toBeNull());
  const before = bar();
  expect(before).not.toBeNull();
  release();
  await vi.waitFor(() => expect(text('Mint')).toBe(true));
  expect(bar()).toBe(before);
});

it('at 1024 px the desktop rules start with the signed-in shell and end with it (desktop spec 6, 8)', async () => {
  win.width = 1024;
  const { useState } = await import('react');
  const { AppShell } = await import('@/client/AppShell');
  const { useNav } = await import('@/client/nav/NavProvider');
  const { LayoutNav } = await import('@/client/nav/LayoutNav');
  const { LocalContext } = await import('@/client/local/context');
  const { DraftStore } = await import('@/client/local/drafts');
  const drafts = new DraftStore(null);
  closeDrafts = () => drafts.close();
  let signIn!: (on: boolean) => void;
  function NavProbe() {
    nav = useNav();
    return null;
  }
  // As App: the way in while signed out (nothing of it is under test here), the shell once signed in.
  function Who() {
    const [on, setOn] = useState(false);
    signIn = setOn;
    return on ? (
      <LocalContext.Provider value={{ userId: 'me', db: null, drafts, hydrated: { states: {}, rooms: null }, close: () => {} }}>
        <AppShell />
      </LocalContext.Provider>
    ) : null;
  }
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <LayoutNav initial={{ name: 'signin' }}>
        <NavProbe />
        <Who />
      </LayoutNav>,
    ),
  );
  // Signed out: the phone's rules, so the wait stacks over sign-in.
  expect(nav.wide).toBe(false);
  await act(async () => nav.push({ name: 'signinWait' }));
  expect([nav.route.name, nav.depth]).toEqual(['signinWait', 2]);

  // Signed in (App starts the navigator over, then shows the shell): the desktop rules.
  await act(async () => {
    nav.reset({ name: 'tab', tab: 'chats' });
    signIn(true);
  });
  await vi.waitFor(() => expect(nav.wide).toBe(true));
  await vi.waitFor(() => expect(row('Mint')).toBeDefined());
  await click(row('Mint'));
  expect([nav.route, nav.depth]).toEqual([{ name: 'room', roomId: 'r1' }, 1]);
  await vi.waitFor(() => expect(row('Nok')).toBeDefined());
  await click(row('Nok'));
  // The list's room swaps the open one instead of stacking.
  expect([nav.route, nav.depth]).toEqual([{ name: 'room', roomId: 'r2' }, 1]);

  // Signed out again: the phone's rules come back.
  await act(async () => {
    signIn(false);
    nav.reset({ name: 'tab', tab: 'chats' });
  });
  expect(nav.wide).toBe(false);
  await vi.waitFor(() => expect(location.pathname).toBe('/'));
  await act(async () => nav.push({ name: 'signin' }));
  await act(async () => nav.push({ name: 'signinWait' }));
  expect([nav.route.name, nav.depth]).toEqual(['signinWait', 2]);
});

it('mobile friend search prefills without sending and keeps the username on a failed request', async () => {
  await mount(393, { name: 'tab', tab: 'friends' });
  await (await import('@/client/pages')).FriendSheets.preload();
  await vi.waitFor(() => expect(row('Mint')).toBeDefined());
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, '@ton-p2v8wd');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(row('เพิ่มเพื่อนคนนี้'));
  const field = document.querySelector<HTMLInputElement>('#add-friend-username')!;
  expect(field.value).toBe('ton-p2v8wd');
  expect(fake.requestFriend).not.toHaveBeenCalled();
  fake.requestFriend.mockRejectedValueOnce(new TypeError('offline'));
  const submit = () => act(async () => {
    field.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await submit();
  expect(field.form!.textContent).toContain('ลองใหม่');
  expect(field.value).toBe('ton-p2v8wd');
  await submit();
  expect(fake.requestFriend.mock.calls).toEqual([['ton-p2v8wd'], ['ton-p2v8wd']]);
  expect(search.value).toBe('');
});

it('Back dismisses the mobile sheet and the next opening starts with a fresh form', async () => {
  await mount(393, { name: 'tab', tab: 'friends' });
  await (await import('@/client/pages')).FriendSheets.preload();
  await act(async () => nav.push({ name: 'addFriend', prefill: 'ton-p2v8wd' }));
  const field = () => document.querySelector<HTMLInputElement>('#add-friend-username');
  expect(field()?.value).toBe('ton-p2v8wd');
  await act(async () => nav.back());
  await vi.waitFor(() => expect(field()).toBeNull());
  await click(row('เพิ่มเพื่อน'));
  expect(field()?.value).toBe('');
  expect(fake.requestFriend).not.toHaveBeenCalled();
});
