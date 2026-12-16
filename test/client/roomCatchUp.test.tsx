import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { ActivityPage } from '@/shared/activity';
import type { Message, RoomEvent, RoomSummary, ServerMsg } from '@/shared/protocol';
import type { Me, Peer } from '@/shared/types';
import type { FriendLists } from '@/client/api';
import type { LocalAccount } from '@/client/local/context';
import type { RoomState } from '@/client/store';

/**
 * A room opened straight from a cold start (a push tap, a reload on /r/:id): the real shell, rooms and
 * session (with a socket the test drives) over a fake API, and a laid-out message list (every row 50 px,
 * a 600 px list, the composer's top at 550 px). A room read from the device's cache must not take the
 * socket's catch-up for messages that arrived while the reader watched (spec 7.2, R64).
 */
const apiMock = vi.hoisted(() => ({
  me: vi.fn(),
  rooms: vi.fn<() => Promise<RoomSummary[]>>(),
  history: vi.fn<(roomId: string, q: unknown) => Promise<Message[]>>(),
  friends: vi.fn<() => Promise<FriendLists>>(async () => ({ friends: [], incoming: [], outgoing: [], blocked: [] })),
  activity: vi.fn<() => Promise<ActivityPage>>(async () => ({ items: [], seenAt: 0, unseen: 0, hasMore: false })),
  activitySeen: vi.fn(async () => null),
  sessions: vi.fn(async () => []),
}));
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
const { NavProvider } = await import('@/client/nav/NavProvider');
const { LocalContext } = await import('@/client/local/context');
const { DraftStore } = await import('@/client/local/drafts');
const { SessionProvider } = await import('@/client/session');
const { emptyRoom, loadInitial } = await import('@/client/store');
// The room's code is in before each start, so no test's clock runs while it loads.
await (await import('@/client/pages')).Room.preload();
await import('@/client/components/Viewer');

/** A WebSocket the test drives. */
class FakeWS {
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
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(m: ServerMsg) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  drop(code: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  static get last(): FakeWS {
    return FakeWS.all[FakeWS.all.length - 1]!;
  }
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

const ME: Me = { id: 'me', username: 'jean-aaaaaa', profileName: 'Jean', isAdmin: false, hasPassword: true, avatarId: null };
const mint: Peer = { userId: 'u2', username: 'mint-aaaaaa', profileName: 'Mint', avatarId: null, online: false, roomId: 'r1' };
const T0 = new Date(2026, 11, 13, 9, 0).getTime();
const msg = (seq: number, roomId = 'r1'): Message => ({
  id: `${roomId}-m${seq}`, roomId, seq, senderId: 'u2', type: 'text', text: `ข้อความ ${seq}`, entities: [], attachmentIds: [], attachments: [],
  replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: T0 + seq * 1000, editedAt: null, deletedAt: null,
});
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const summary = (id: string, lastCursor: number, readSeq: number): RoomSummary => ({
  id, kind: 'direct', peer: { ...mint, roomId: id }, lastCursor, lastMessage: msg(lastCursor, id), unread: lastCursor - readSeq, canSend: true, notify: 'all', blockedByMe: false,
  members: [
    { userId: 'me', lastReadSeq: readSeq, lastDeliveredSeq: lastCursor, canSend: true },
    { userId: 'u2', lastReadSeq: lastCursor, lastDeliveredSeq: lastCursor, canSend: true },
  ],
});
/** A room as the device's cache holds it: messages 1..`upTo` (event cursor = seq), my read cursor at `readSeq`. */
const cached = (upTo: number, readSeq: number): RoomState => ({
  ...loadInitial(emptyRoom(), { cursor: upTo, messages: range(1, upTo).map((s) => msg(s)) }),
  members: { me: { lastReadSeq: readSeq, lastDeliveredSeq: upTo }, u2: { lastReadSeq: upTo, lastDeliveredSeq: upTo } },
});
const created = (seqs: number[], roomId = 'r1'): RoomEvent[] => seqs.map((s) => ({ cursor: s, kind: 'message.created', message: msg(s, roomId) }));

// ---- the laid-out list ----
const ROW = 50;
const VIEW = 600;
const BAR_TOP = 550;
let scrollTop = 0;
const scroller = () => document.querySelector<HTMLElement>('[data-chat-scroller]');
const isScroller = (el: Element) => el.hasAttribute('data-chat-scroller');
/** The list's rows in order: each message and the "ข้อความใหม่" line (date rows take no height here). */
const rows = () => [...(scroller()?.querySelectorAll<HTMLElement>('[id^="msg-"], #unread-divider') ?? [])];
const contentHeight = () => Math.max(VIEW, rows().length * ROW);
const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
const spies: { mockRestore(): void }[] = [];

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('WebSocket', FakeWS);
  vi.stubGlobal('requestIdleCallback', () => 0);
  vi.stubGlobal('cancelIdleCallback', () => {});
  FakeWS.all = [];
  scrollTop = 0;
  apiMock.rooms.mockReset();
  apiMock.history.mockReset().mockResolvedValue([]);
  spies.push(
    vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(function (this: HTMLElement) {
      return isScroller(this) ? scrollTop : 0;
    }),
    vi.spyOn(HTMLElement.prototype, 'scrollTop', 'set').mockImplementation(function (this: HTMLElement, v: number) {
      if (isScroller(this)) scrollTop = Math.min(Math.max(0, v), contentHeight() - VIEW);
    }),
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return isScroller(this) ? contentHeight() : 0;
    }),
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return isScroller(this) ? VIEW : 0;
    }),
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (isScroller(this)) return rect(0, VIEW);
      // The composer's bar (Room's bottom bar).
      if (this.style.bottom === 'var(--kb, 0px)') return rect(BAR_TOP, VIEW);
      const i = rows().indexOf(this);
      return i < 0 ? rect(0, 0) : rect(i * ROW - scrollTop, (i + 1) * ROW - scrollTop);
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  while (spies.length) spies.pop()!.mockRestore();
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Opens `/r/<roomId>` at a cold start, with `states` (and the list) read from the device's cache. */
async function coldStart(roomId: string, states: Record<string, RoomState>, list: RoomSummary[]): Promise<FakeWS> {
  apiMock.rooms.mockResolvedValue(list);
  const local: LocalAccount = { userId: 'me', db: null, drafts: new DraftStore(null), hydrated: { states, rooms: list }, close: () => {} };
  await act(async () =>
    root.render(
      <LocalContext.Provider value={local}>
        <SessionProvider me={ME} pendingAdd={null} clearPendingAdd={() => {}} onSignedOut={() => {}}>
          <NavProvider initial={{ name: 'room', roomId }} wide={false}>
            <AppShell />
          </NavProvider>
        </SessionProvider>
      </LocalContext.Provider>,
    ),
  );
  await vi.waitFor(() => expect(scroller()).not.toBeNull());
  return FakeWS.last;
}

const reads = (ws: FakeWS) =>
  ws.sent
    .filter((s) => s !== 'ping')
    .map((s) => JSON.parse(s) as { t: string; seq?: number })
    .filter((f) => f.t === 'read')
    .map((f) => f.seq!);
const divider = () => document.getElementById('unread-divider');
const bottomOf = (id: string) => document.getElementById(`msg-${id}`)!.getBoundingClientRect().bottom;
const padTop = () => parseFloat(getComputedStyle(scroller()!).paddingTop) || 0;
/** Lets what a frame starts run out: effects, the read batcher's second, the list fetch. */
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(1_500)));

/** The newest message whose bottom edge is above the composer's top (1 px slack, R64). */
function lastAboveComposer(seqs: number[], roomId = 'r1'): number {
  let last = 0;
  for (const s of seqs) if (bottomOf(`${roomId}-m${s}`) <= BAR_TOP + 1) last = s;
  return last;
}

it("a cached room read up to N, with N+1..N+30 in the hello's reply: the line sits at N+1, the first scroll goes to it, and only what came into view is read", async () => {
  const N = 10;
  const ws = await coldStart('r1', { r1: cached(N, N) }, [summary('r1', N, N)]);
  // Shown from the cache at once; nothing is read before the room has caught up.
  expect(document.getElementById(`msg-r1-m${N}`)).not.toBeNull();
  await settle();
  expect(reads(ws)).toEqual([]);

  await act(async () => ws.open());
  await act(async () => ws.receive({ t: 'events', roomId: 'r1', events: created(range(N + 1, N + 30)) }));
  await settle();

  // The "ข้อความใหม่" line comes right before N+1, and the first scroll put it just under the header.
  expect(divider()).not.toBeNull();
  expect(divider()!.nextElementSibling?.querySelector(`#msg-r1-m${N + 1}`)).not.toBeNull();
  expect(divider()!.getBoundingClientRect().top).toBe(padTop());
  // Read only up to the last message above the composer, never the newest one under it.
  const seen = lastAboveComposer(range(N + 1, N + 30));
  expect(seen).toBeGreaterThan(N);
  expect(seen).toBeLessThan(N + 30);
  expect(Math.max(...reads(ws))).toBe(seen);
});

it('a live message that reaches the socket before the hello reply (a gap) leaves the room catching up; the reply fills it and the room opens at its line', async () => {
  const N = 10;
  const ws = await coldStart('r1', { r1: cached(N, N) }, [summary('r1', N, N)]);
  await act(async () => ws.open());
  // The peer sends while the server is still answering the hello: the live event comes first, past a gap.
  await act(async () => ws.receive({ t: 'events', roomId: 'r1', events: created([N + 30]) }));
  await settle();
  expect(divider()).toBeNull();
  expect(reads(ws)).toEqual([]);
  await act(async () => ws.receive({ t: 'events', roomId: 'r1', events: created(range(N + 1, N + 30)) }));
  await settle();
  expect(divider()!.nextElementSibling?.querySelector(`#msg-r1-m${N + 1}`)).not.toBeNull();
  expect(divider()!.getBoundingClientRect().top).toBe(padTop());
  const seen = lastAboveComposer(range(N + 1, N + 30));
  expect(seen).toBeLessThan(N + 30);
  expect(Math.max(...reads(ws))).toBe(seen);
});

it('scrolled up to the older messages while the room catches up: once it has caught up, a reader at the bottom still follows a new message', async () => {
  // Kept 11..30 (older pages exist), all read.
  const kept: RoomState = { ...loadInitial(emptyRoom(), { cursor: 30, messages: range(11, 30).map((s) => msg(s)) }), members: cached(30, 30).members };
  const ws = await coldStart('r1', { r1: kept }, [summary('r1', 30, 30)]);
  apiMock.history.mockResolvedValue(range(1, 10).map((s) => msg(s)));
  await act(async () => ws.open());
  // The reader goes up to the top, and asks for the older messages, before the hello reply.
  await act(async () => {
    scroller()!.scrollTop = 0;
    scroller()!.dispatchEvent(new Event('scroll'));
  });
  const more = [...document.querySelectorAll('button')].find((b) => b.textContent === 'โหลดข้อความเก่า');
  await act(async () => more?.click());
  await settle();
  // Nothing new: the room settles at its end.
  await act(async () => ws.receive({ t: 'events', roomId: 'r1', events: [] }));
  await settle();
  const bottom = () => scroller()!.scrollHeight - scroller()!.clientHeight;
  expect(scrollTop).toBe(bottom());
  // A new message comes in: the reader at the bottom follows it.
  await act(async () => ws.receive({ t: 'events', roomId: 'r1', events: created([31]) }));
  await settle();
  expect(scrollTop).toBe(bottom());
  expect(apiMock.history).not.toHaveBeenCalled();
});

it('a cached room whose catch-up is a reset opens at the line of the room loaded again', async () => {
  const N = 10;
  const ws = await coldStart('r1', { r1: cached(N, N) }, [summary('r1', N, N)]);
  apiMock.rooms.mockResolvedValue([summary('r1', N + 30, N)]);
  apiMock.history.mockResolvedValue(range(N - 9, N + 30).map((s) => msg(s)));
  await act(async () => ws.open());
  await act(async () => ws.receive({ t: 'reset', roomId: 'r1' }));
  await settle();
  await vi.waitFor(() => expect(divider()).not.toBeNull());
  expect(divider()!.nextElementSibling?.querySelector(`#msg-r1-m${N + 1}`)).not.toBeNull();
  expect(divider()!.getBoundingClientRect().top).toBe(padTop());
  expect(Math.max(...reads(ws))).toBe(lastAboveComposer(range(N + 1, N + 30)));
});

it('no reply for the room (the server left it out): it starts from the cache 3 s after the socket opened', async () => {
  // Read up to 5 of 20: the cache alone places the line at 6.
  const ws = await coldStart('r1', { r1: cached(20, 5) }, [summary('r1', 20, 5)]);
  await act(async () => ws.open());
  await act(async () => void (await vi.advanceTimersByTimeAsync(2_900)));
  expect(divider()).toBeNull();
  expect(reads(ws)).toEqual([]);
  await settle();
  expect(divider()!.nextElementSibling?.querySelector('#msg-r1-m6')).not.toBeNull();
  expect(Math.max(...reads(ws))).toBe(lastAboveComposer(range(6, 20)));
});

it('an offline start (the socket fails before it opens): the room starts from the cache at once', async () => {
  const ws = await coldStart('r1', { r1: cached(20, 5) }, [summary('r1', 20, 5)]);
  expect(divider()).toBeNull();
  await act(async () => ws.drop(1006));
  expect(divider()!.nextElementSibling?.querySelector('#msg-r1-m6')).not.toBeNull();
});

it('a room that is not in the cache loads over HTTP and opens at its line without waiting for the socket', async () => {
  apiMock.history.mockResolvedValue(range(1, 20).map((s) => msg(s, 'r2')));
  await coldStart('r2', {}, [summary('r2', 20, 5)]);
  // The socket is still connecting: nothing waits for it.
  await vi.waitFor(() => expect(divider()).not.toBeNull());
  expect(divider()!.nextElementSibling?.querySelector('#msg-r2-m6')).not.toBeNull();
  expect(divider()!.getBoundingClientRect().top).toBe(padTop());
});

it.each([1, 18])('does not read behind the viewer, restores the original position and measures visible rows after closing (%i new)', async count => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['x']), { status: 200 })));
  const s = cached(2, 2);
  const m = s.messages.get('r1-m2')!;
  m.type = 'attachment';
  m.attachmentIds = ['pic'];
  m.attachments = [{ id: 'pic', kind: 'image', mime: 'image/jpeg', size: 500, name: null, width: 80, height: 80, durationMs: null, placeholder: null, hasThumb: false }];
  const ws = await coldStart('r1', { r1: s }, [summary('r1', 2, 2)]);
  await act(async () => ws.open());
  await act(async () => ws.receive({ t: 'events', roomId: 'r1', events: [] }));
  await settle();
  const originalTop = scrollTop;
  await act(async () => document.querySelector<HTMLButtonElement>('[data-attachment-id="pic"]')!.click());
  await act(async () => { await import('@/client/components/Viewer'); });
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  const seqs = range(3, count + 2);
  await act(async () => ws.receive({ t: 'events', roomId: 'r1', events: created(seqs) }));
  await settle();
  expect(reads(ws)).toEqual([]);
  expect(ws.sent.map(f => f === 'ping' ? null : JSON.parse(f))).toContainEqual({ t: 'delivered', roomId: 'r1', seq: count + 2 });
  expect(scrollTop).toBe(originalTop);
  await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="ปิด"]')!.click());
  await settle();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(scrollTop).toBe(originalTop);
  expect(divider()?.nextElementSibling?.querySelector('#msg-r1-m3')).toBeTruthy();
  expect(Math.max(...reads(ws))).toBe(lastAboveComposer(seqs));
});
