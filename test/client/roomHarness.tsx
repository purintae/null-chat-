import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import type { ActivityPage } from '@/shared/activity';
import type { ReactionState } from '@/shared/reactions';
import type { Message, PinRef, RoomEvent, RoomPins, RoomSummary, ScheduledMessage, SearchResult, ServerMsg } from '@/shared/protocol';
import type { Me, Peer } from '@/shared/types';
import type { FriendLists, HistoryQuery } from '@/client/api';
import type { LocalAccount } from '@/client/local/context';
import type { AccountDb, PendingText } from '@/client/local/db';
import type { Nav } from '@/client/nav/NavProvider';
import type { Route } from '@/client/nav/routes';
import type { RoomState } from '@/client/store';

/**
 * One room with a friend (Mint) in the real shell, over a fake API and a socket the test drives, as in
 * roomCatchUp.test.tsx: a laid-out list (a row 50 px unless the test says otherwise, a 600 px list, the composer's
 * top at 550 px).
 * Importing it installs the mocks and the before/after hooks of the test file: import it before the app's code.
 */
const apiMock = vi.hoisted(() => ({
  me: vi.fn(),
  rooms: vi.fn<() => Promise<RoomSummary[]>>(),
  history: vi.fn<(roomId: string, q: HistoryQuery, signal?: AbortSignal) => Promise<Message[]>>(),
  lookup: vi.fn<(roomId: string, ids: string[]) => Promise<Message[]>>(),
  search: vi.fn<(roomId: string, q: string, before: number | undefined, signal: AbortSignal) => Promise<SearchResult>>(),
  pins: vi.fn<(roomId: string) => Promise<RoomPins>>(),
  pin: vi.fn<(roomId: string, id: string, replace?: string) => Promise<RoomPins>>(),
  unpin: vi.fn<(roomId: string, id: string) => Promise<RoomPins>>(),
  reactions: vi.fn<(roomId: string, id: string, change?: { emoji: string; active: boolean }) => Promise<ReactionState>>(),
  friends: vi.fn<() => Promise<FriendLists>>(async () => ({ friends: [], incoming: [], outgoing: [], blocked: [] })),
  activity: vi.fn<() => Promise<ActivityPage>>(async () => ({ items: [], seenAt: 0, unseen: 0, hasMore: false })),
  activitySeen: vi.fn(async () => null),
  sessions: vi.fn(async () => []),
  sentTexts: vi.fn<(roomId: string, ids: string[]) => Promise<Message[]>>(async () => []),
  scheduled: vi.fn<(roomId: string) => Promise<{ items: ScheduledMessage[] }>>(),
  schedule: vi.fn<(roomId: string, id: string, m: { text: string; sendAt: number; replyToId?: string }) => Promise<{ items: ScheduledMessage[] }>>(),
  reschedule: vi.fn<(roomId: string, id: string, change: { text?: string; sendAt?: number }) => Promise<{ items: ScheduledMessage[] }>>(),
  cancelScheduled: vi.fn<(roomId: string, id: string) => Promise<{ items: ScheduledMessage[] }>>(),
  sendScheduled: vi.fn<(roomId: string, id: string) => Promise<{ items: ScheduledMessage[] }>>(),
}));
export { apiMock };
vi.mock('@/client/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/client/api')>()), api: apiMock }));
vi.mock('@/client/push/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/push/push')>()),
  pushSupport: () => 'unsupported',
  isPushOn: async () => false,
  setBadge: () => {},
  closeRoomNotifications: async () => {},
  resyncPush: async () => {},
  disablePush: async () => {},
}));

const { AppShell } = await import('@/client/AppShell');
const { NavProvider, useNav } = await import('@/client/nav/NavProvider');
const { LocalContext } = await import('@/client/local/context');
const { DraftStore } = await import('@/client/local/drafts');
const { SessionProvider } = await import('@/client/session');
const { emptyRoom, loadInitial, reconcilePins } = await import('@/client/store');
const { toast } = await import('@/client/ui/toast');
// Lazy code is in before each start, so no test's clock runs while it loads.
await (await import('@/client/pages')).Room.preload();
await import('@/client/components/room/PinnedSheet');

/** A WebSocket the test drives. */
export class FakeWS {
  static all: FakeWS[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  constructor(public url: string) {
    FakeWS.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  static get last(): FakeWS {
    return FakeWS.all[FakeWS.all.length - 1]!;
  }
}

export const ME: Me = { id: 'me', username: 'ann-aaaaaa', profileName: 'Ann', isAdmin: false, hasPassword: true, avatarId: null };
export const mint: Peer = { userId: 'u2', username: 'mint-aaaaaa', profileName: 'Mint', avatarId: null, online: false, roomId: 'r1' };
const T0 = new Date(2026, 11, 13, 9, 0).getTime();
export const msg = (seq: number, over: Partial<Message> = {}, roomId = 'r1'): Message => ({
  id: `${roomId}-m${seq}`, roomId, seq, senderId: 'u2', type: 'text', text: `ข้อความ ${seq}`, entities: [], attachmentIds: [], attachments: [],
  replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: T0 + seq * 1000, editedAt: null, deletedAt: null, ...over,
});
export const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
export const ref = (seq: number, by = 'u2', roomId = 'r1'): PinRef => ({ messageId: `${roomId}-m${seq}`, seq, by, at: seq });
/** What the server answers for pins on `messages`, at `version`. */
export const pinsOf = (version: number, ...messages: (Message | [Message, string])[]): RoomPins => {
  const list = messages.map((m) => (Array.isArray(m) ? m : ([m, 'u2'] as const)));
  return { version, pins: list.map(([m, by]) => ref(m.seq, by, m.roomId)), messages: list.map(([m]) => m) };
};
export const summary = (id: string, lastCursor: number, over: Partial<RoomSummary> = {}): RoomSummary => ({
  id, kind: 'direct', peer: { ...mint, roomId: id }, lastCursor, lastMessage: msg(lastCursor, {}, id), unread: 0, canSend: true, notify: 'all', blockedByMe: false,
  members: [
    { userId: 'me', lastReadSeq: lastCursor, lastDeliveredSeq: lastCursor, canSend: true },
    { userId: 'u2', lastReadSeq: lastCursor, lastDeliveredSeq: lastCursor, canSend: true },
  ],
  ...over,
});
/** A room as this device holds it: `messages`, all read, and its pins when they are known. */
export const held = (messages: Message[], pins?: RoomPins, cursor = messages.at(-1)!.seq): RoomState => {
  const s: RoomState = {
    ...loadInitial(emptyRoom(), { cursor, messages }),
    members: { me: { lastReadSeq: cursor, lastDeliveredSeq: cursor }, u2: { lastReadSeq: cursor, lastDeliveredSeq: cursor } },
  };
  return pins ? reconcilePins(s, pins) : s;
};

// ---- the laid-out list ----
export const ROW = 50;
export const VIEW = 600;
export const BAR_TOP = 550;
/**
 * `anchoring`: as Chrome does by itself (scroll anchoring), rows added above what is on screen move the list
 * with them the next time its layout is read. Safari leaves the list where it was.
 * `heightOf`: a row's height, asked each time the layout is read, so it can go by what the row shows.
 * `under`: the room under the last row, which a keyboard makes. When it goes, a list that stood further down than it
 * now reaches stands at its end, as in every browser.
 */
export const list = { scrollTop: 0, anchoring: false, heightOf: (_row: HTMLElement): number => ROW, under: 0 };
/** Where row `i` starts, from the top of the first one. */
const startOf = (i: number) => rows().slice(0, i).reduce((sum, row) => sum + list.heightOf(row), 0);
let anchor: { row: HTMLElement; offset: number } | null = null;
const holdAnchor = () => {
  let bottom = 0;
  const row = rows().find((el) => (bottom += list.heightOf(el)) > list.scrollTop);
  anchor = row ? { row, offset: bottom - list.heightOf(row) - list.scrollTop } : null;
};
const settleAnchor = () => {
  if (!list.anchoring || !anchor) return;
  const i = rows().indexOf(anchor.row);
  if (i >= 0) list.scrollTop = startOf(i) - anchor.offset;
};
export const scroller = () => document.querySelector<HTMLElement>('[data-chat-scroller]');
const isScroller = (el: Element) => el.hasAttribute('data-chat-scroller');
const rows = () => [...(scroller()?.querySelectorAll<HTMLElement>('[id^="msg-"], #unread-divider') ?? [])];
/** The header's height, which `resizeHeader` changes, as a bar that comes or goes does. */
const header = { height: 100 };
/** The list's room for the header above its first row, over the 100 px it starts with: it follows once the room has measured it. */
const headerGrown = () => (parseFloat(scroller()?.parentElement?.style.getPropertyValue('--bar-top') ?? '') || 100) - 100;
const observers = new Set<{ cb: () => void; els: Set<Element> }>();
class FakeResizeObserver {
  private readonly me: { cb: () => void; els: Set<Element> };
  constructor(cb: () => void) {
    this.me = { cb, els: new Set() };
    observers.add(this.me);
  }
  observe(el: Element) {
    this.me.els.add(el);
  }
  unobserve(el: Element) {
    this.me.els.delete(el);
  }
  disconnect() {
    observers.delete(this.me);
  }
}
const isHeader = (el: Element) => el instanceof HTMLElement && el.style.top === 'var(--vv-top, 0px)';
export const resizeHeader = (by: number) =>
  act(async () => {
    header.height += by;
    for (const o of [...observers]) if ([...o.els].some(isHeader)) o.cb();
  });
/** `el` has another size: whoever watches it hears of it. */
export const resized = (el: Element) =>
  act(async () => {
    for (const o of [...observers]) if (o.els.has(el)) o.cb();
  });
export const contentHeight = () => Math.max(VIEW, headerGrown() + startOf(rows().length) + list.under);
/** Before anything of the layout is read. */
const clamp = () => void (list.scrollTop = Math.min(list.scrollTop, contentHeight() - VIEW));
const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
/** Where a message's row starts, from the top of the list as it is scrolled now. */
export const topOf = (id: string) => document.getElementById(`msg-${id}`)!.getBoundingClientRect().top;
const spies: { mockRestore(): void }[] = [];

export let host: HTMLDivElement;
export let nav: Nav;
let root: Root;

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('WebSocket', FakeWS);
  // Files: a picture the page asks after is there.
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(1))));
  vi.stubGlobal('requestIdleCallback', () => 0);
  vi.stubGlobal('cancelIdleCallback', () => {});
  FakeWS.all = [];
  list.scrollTop = 0;
  list.anchoring = false;
  list.heightOf = () => ROW;
  list.under = 0;
  anchor = null;
  header.height = 100;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  apiMock.rooms.mockReset();
  apiMock.history.mockReset().mockResolvedValue([]);
  apiMock.lookup.mockReset().mockResolvedValue([]);
  apiMock.search.mockReset().mockResolvedValue({ messages: [], more: false });
  apiMock.pins.mockReset().mockResolvedValue({ version: 0, pins: [], messages: [] });
  apiMock.pin.mockReset();
  apiMock.unpin.mockReset();
  apiMock.reactions.mockReset();
  for (const call of [apiMock.scheduled, apiMock.schedule, apiMock.reschedule, apiMock.cancelScheduled, apiMock.sendScheduled]) {
    call.mockReset().mockResolvedValue({ items: [] });
  }
  spies.push(
    vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(function (this: HTMLElement) {
      if (!isScroller(this)) return 0;
      settleAnchor();
      clamp();
      return list.scrollTop;
    }),
    vi.spyOn(HTMLElement.prototype, 'scrollTop', 'set').mockImplementation(function (this: HTMLElement, v: number) {
      if (!isScroller(this)) return;
      list.scrollTop = Math.min(Math.max(0, v), contentHeight() - VIEW);
      holdAnchor();
    }),
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (!isScroller(this)) return 0;
      settleAnchor();
      return contentHeight();
    }),
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return isScroller(this) ? VIEW : 0;
    }),
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (isScroller(this)) return rect(0, VIEW);
      if (this.style.bottom === 'var(--kb, 0px)') return rect(BAR_TOP, VIEW);
      // The scroll-down button, 44 px and 8 px over the composer.
      if (this.style.bottom.startsWith('calc(var(--bar-bottom')) return rect(BAR_TOP - 52, BAR_TOP - 8);
      // A found word: 20 px in the middle of its row.
      const marked = this.tagName === 'MARK' && this.closest<HTMLElement>('[id^="msg-"]');
      if (marked) {
        const { top, height } = marked.getBoundingClientRect();
        return rect(top + (height - 20) / 2, top + (height + 20) / 2);
      }
      const i = rows().indexOf(this);
      if (i < 0) return rect(0, 0);
      clamp();
      const top = headerGrown() + startOf(i) - list.scrollTop;
      return rect(top, top + list.heightOf(this));
    }),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return isHeader(this) ? header.height : 0;
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  // The toaster outlives the page: a toast left on it would show in the next test.
  await act(async () => void toast.dismiss());
  await settle(1_000);
  await act(async () => root.unmount());
  while (spies.length) spies.pop()!.mockRestore();
  host.remove();
  resizeWindow(PHONE);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Takes the shell away, as a sign-out does, while the test goes on; `openRoom` can start it again. */
export const leave = () =>
  act(async () => {
    root.unmount();
    root = createRoot(host);
  });
/** Lets `ms` pass, with what it starts. */
export const settle = (ms = 1_500) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** Two animation frames and what they start. */
export const frames = () =>
  act(async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
  });

function NavProbe() {
  nav = useNav();
  return null;
}

const PHONE = window.innerWidth;
const resizeWindow = (width: number) => (window as unknown as { happyDOM: { setInnerWidth(width: number): void } }).happyDOM.setInnerWidth(width);

/** Opens r1 (or the app at `route`) on the phone, or in a window `width` px wide, from what this device holds, the socket connected (unless `offline`). */
export async function openRoom(state: RoomState, opts: { offline?: boolean; connecting?: boolean; width?: number; summaries?: RoomSummary[]; states?: Record<string, RoomState>; db?: AccountDb; pendingTexts?: PendingText[]; local?: LocalAccount; route?: Route } = {}): Promise<FakeWS> {
  if (opts.width) resizeWindow(opts.width);
  const summaries = opts.summaries ?? [summary('r1', state.cursor)];
  if (opts.offline) apiMock.rooms.mockRejectedValue(new TypeError('offline'));
  else apiMock.rooms.mockResolvedValue(summaries);
  const hydrated = { states: { r1: state, ...opts.states }, rooms: summaries };
  const local: LocalAccount = opts.local
    ? { ...opts.local, hydrated }
    : { userId: 'me', db: opts.db ?? null, drafts: new DraftStore(null), hydrated, pendingTexts: opts.pendingTexts, close: () => {} };
  await act(async () =>
    root.render(
      <LocalContext.Provider value={local}>
        <SessionProvider me={ME} pendingAdd={null} clearPendingAdd={() => {}} onSignedOut={() => {}}>
          <NavProvider initial={opts.route ?? { name: 'room', roomId: 'r1' }} wide={opts.width !== undefined}>
            <NavProbe />
            <AppShell />
          </NavProvider>
        </SessionProvider>
      </LocalContext.Provider>,
    ),
  );
  await vi.waitFor(() => expect(scroller()).not.toBeNull());
  // `connecting`: the socket is open, and its answer for the room has not come.
  if (opts.connecting) {
    await connect();
    return FakeWS.last;
  }
  if (opts.offline) await drop();
  else {
    await connect();
    await receive({ t: 'events', roomId: 'r1', events: [] });
  }
  await settle();
  return FakeWS.last;
}
export const connect = () =>
  act(async () => {
    FakeWS.last.readyState = 1;
    FakeWS.last.onopen?.();
  });
export const drop = () =>
  act(async () => {
    FakeWS.last.readyState = 3;
    FakeWS.last.onclose?.({ code: 1006 });
  });
export const receive = (m: ServerMsg) => act(async () => FakeWS.last.onmessage?.({ data: JSON.stringify(m) }));
export const event = (...events: RoomEvent[]) => receive({ t: 'events', roomId: 'r1', events });
/** `read` frames this device sent. */
export const reads = () =>
  FakeWS.all.flatMap((ws) => ws.sent).filter((s) => s !== 'ping').map((s) => JSON.parse(s) as { t: string; seq?: number }).filter((f) => f.t === 'read').map((f) => f.seq!);

export const click = (el: Element) =>
  act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  });
const visible = (el: Element) => !el.closest('[hidden],[inert]');
export const byRole = (role: string, name?: string | RegExp) =>
  [...document.querySelectorAll<HTMLElement>(role === 'button' ? 'button,[role="button"]' : `[role="${role}"]`)].filter((el) => {
    const label = el.getAttribute('aria-label') ?? el.textContent ?? '';
    return visible(el) && (name === undefined || (typeof name === 'string' ? label.trim() === name : name.test(label)));
  });
/** Opens a message's menu and gives its items' names. */
export async function openMenu(id: string): Promise<string[]> {
  await act(async () => void document.querySelector(`[data-msg-id="${id}"]`)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await settle(300);
  return byRole('menuitem').map((el) => el.textContent!.trim());
}
export async function choose(name: string) {
  await click(byRole('menuitem').find((el) => el.textContent!.trim() === name)!);
  await settle(700);
}
export const text = () => document.body.textContent ?? '';
/** The toasts on screen. */
export const toasts = () => [...document.querySelectorAll('[data-slot="toast-title"]')].map((el) => el.textContent);
