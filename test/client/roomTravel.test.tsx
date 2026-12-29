import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Message } from '@/shared/protocol';
import { apiMock, connect, drop, held, ME, msg, range, receive, settle, summary, toasts } from './roomHarness';
import { ApiError, type HistoryQuery } from '@/client/api';
import type { LocalAccount } from '@/client/local/context';
import { LocalContext } from '@/client/local/context';
import { DraftStore } from '@/client/local/drafts';
import { findMessage } from '@/client/oldRange';
import { RoomsProvider, useRoomActions, useRoomsData, type RoomActions, type RoomsData } from '@/client/rooms';
import { SessionProvider } from '@/client/session';
import { AppToaster } from '@/client/ui/toast';

/** The room's commands on their own (no screen), over the harness's fake API and socket. */
let actions: RoomActions;
let data: RoomsData;
function Probe() {
  actions = useRoomActions();
  data = useRoomsData();
  return null;
}
const room = () => data.states.r1!;
const id = (seq: number) => `r1-m${seq}`;
/** `seq` is shared with the room's other events: here no two messages have numbers that follow each other. */
const seqs = (from: number, to: number) => range(from / 2, to / 2).map((n) => n * 2);
const page = (from: number, to: number) => seqs(from, to).map((s) => msg(s));
const ids = (from: number, to: number) => seqs(from, to).map(id);

/** What the server answers for a room whose newest message is `newest`. */
const server = (newest: number) => async (_: string, q: HistoryQuery) => {
  const all = page(2, newest);
  const limit = q.limit ?? 50;
  if (q.aroundId !== undefined) {
    const at = all.findIndex((m) => m.id === q.aroundId);
    if (at < 0) throw new ApiError(404, 'not_found');
    return all.slice(Math.max(0, at - limit / 2), at + limit / 2);
  }
  if (q.from !== undefined) return all.filter((m) => m.seq >= q.from!).slice(0, limit);
  return all.filter((m) => m.seq < (q.before ?? Infinity)).slice(-limit);
};
/** From now on `history` answers only when it is told to, each request in turn. */
function hang() {
  const waiting: ((messages: Message[]) => void)[] = [];
  apiMock.history.mockImplementation(() => new Promise((ok) => waiting.push(ok)));
  return (messages: Message[]) => act(async () => waiting.shift()!(messages));
}

let root: Root | null = null;
/** The rooms as this device starts with them: r1 holds its messages `from` to `to`, the server has up to `newest`. */
async function start(from = 4_882, to = 5_000, newest = to) {
  apiMock.history.mockImplementation(server(newest));
  apiMock.rooms.mockResolvedValue([summary('r1', newest)]);
  await act(async () => root?.unmount());
  const local: LocalAccount = { userId: 'me', db: null, drafts: new DraftStore(null), hydrated: { states: { r1: held(page(from, to)) }, rooms: null }, close: () => {} };
  root = createRoot(document.createElement('div'));
  await act(async () =>
    root!.render(
      <LocalContext.Provider value={local}>
        <SessionProvider me={ME} pendingAdd={null} clearPendingAdd={() => {}} onSignedOut={() => {}}>
          <RoomsProvider>
            <Probe />
            <AppToaster />
          </RoomsProvider>
        </SessionProvider>
      </LocalContext.Provider>,
    ),
  );
  await connect();
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

/** Runs a command to its end, with what it changes on screen. */
async function run<T>(command: () => Promise<T>): Promise<T> {
  let out!: T;
  await act(async () => {
    out = await command();
  });
  return out;
}
const goTo = (seq: number, signal?: AbortSignal) => run(() => actions.goTo('r1', id(seq), { signal }));

it('goTo: loaded needs no request and leaves the old range; far asks once with aroundId', async () => {
  await start();
  const [first, live] = [actions, room()];
  const { signal } = new AbortController();
  expect(await goTo(200, signal)).toBe('found');
  expect(apiMock.history.mock.calls).toEqual([['r1', { aroundId: id(200), limit: 50 }, signal]]);
  expect(room().range).toMatchObject({ target: id(200), hasOlder: true, order: ids(150, 248) });
  expect(room().messages).toBe(live.messages);
  expect(data.meta.r1!.hasMore).toBe(true);

  // Another message of the same stretch: it stays as it is.
  const { range: old } = room();
  expect(await goTo(248)).toBe('found');
  expect(room().range).toBe(old);
  // One of the latest messages: they are what shows again.
  expect(await goTo(4_990)).toBe('found');
  expect(room().range).toBeUndefined();
  expect(room().messages).toBe(live.messages);
  expect(apiMock.history).toHaveBeenCalledTimes(1);

  // Older messages are left when the page has the full 25 before the one asked for.
  await goTo(52);
  expect(room().range).toMatchObject({ hasOlder: true, order: ids(2, 100) });
  await goTo(4_990);
  await goTo(50);
  expect(room().range).toMatchObject({ hasOlder: false, order: ids(2, 98) });
  // The room's own list knows what it knew: nothing of this is about it.
  expect(data.meta.r1!.hasMore).toBe(true);
  expect(actions).toBe(first);

  // A server from before `aroundId` sends the latest page: a full one, with the message near its top.
  await start(2, 40, 300);
  apiMock.history.mockResolvedValueOnce(page(202, 300));
  expect(await goTo(212)).toBe('found');
  expect(room().range).toMatchObject({ target: id(212), hasOlder: true, order: ids(202, 300) });
});

it('goTo: 404 is missing; 503, a dead line and a page without the message are failed', async () => {
  await start();
  const before = room();
  apiMock.history.mockRejectedValueOnce(new ApiError(404, 'not_found'));
  expect(await goTo(200)).toBe('missing');
  apiMock.history.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
  expect(await goTo(200)).toBe('failed');
  apiMock.history.mockRejectedValueOnce(new TypeError('network'));
  expect(await goTo(200)).toBe('failed');
  // The line went dead in the middle of the answer (api.ts reads that as an empty one).
  apiMock.history.mockResolvedValueOnce(null as never);
  expect(await goTo(200)).toBe('failed');
  // A server from before `aroundId` does not know it, and sends the latest page.
  apiMock.history.mockResolvedValueOnce(page(4_902, 5_000));
  expect(await goTo(200)).toBe('failed');
  apiMock.history.mockResolvedValueOnce([]);
  expect(await goTo(200)).toBe('failed');
  expect(room()).toBe(before);

  // The same with an older stretch open: that one stays.
  await goTo(1_000);
  const open = room();
  apiMock.history.mockResolvedValueOnce(page(4_902, 5_000));
  expect(await goTo(200)).toBe('failed');
  expect(room()).toBe(open);
});

it('goTo: stopped at once, and a late page changes nothing', async () => {
  await start();
  const before = room();
  const answer = hang();
  const way = new AbortController();
  const reach = vi.fn();
  void actions.goTo('r1', id(200), { signal: way.signal }).then(reach);
  await settle(0);
  expect(reach).not.toHaveBeenCalled();
  way.abort();
  await settle(0);
  expect(reach.mock.calls).toEqual([['stopped']]);
  await answer(page(150, 248));
  expect(room()).toBe(before);

  // The page and the stop at the same moment.
  const close = new AbortController();
  const both = actions.goTo('r1', id(200), { signal: close.signal });
  const landed = answer(page(150, 248));
  close.abort();
  await landed;
  expect(await both).toBe('stopped');
  // Stopped before it began: nothing is asked for.
  expect(await goTo(200, way.signal)).toBe('stopped');
  expect(apiMock.history).toHaveBeenCalledTimes(2);
  expect(room()).toBe(before);
});

it('goTo: the room loaded again meanwhile → failed, whatever the answer', async () => {
  await start();
  let refuse!: (error: Error) => void;
  apiMock.history.mockImplementationOnce(() => new Promise((_, fail) => (refuse = fail)));
  const refused = actions.goTo('r1', id(200));
  await receive({ t: 'reset', roomId: 'r1' });
  // About the room as it was before.
  await act(async () => refuse(new ApiError(404, 'not_found')));
  expect(await refused).toBe('failed');

  const answer = hang();
  const reach = actions.goTo('r1', id(200));
  await receive({ t: 'reset', roomId: 'r1' });
  await answer(page(150, 248));
  expect(await reach).toBe('failed');
  expect(room().range).toBeUndefined();
  await answer(page(4_902, 5_000));
  expect(room().order).toEqual(ids(4_902, 5_000));
  expect(data.meta.r1).toMatchObject({ status: 'ready', hasMore: true });
});

it('loadNewer asks from the last message and refuses a page that lacks it', async () => {
  await start();
  expect(await run(() => actions.loadNewer('r1'))).toBe(false);
  expect(apiMock.history).not.toHaveBeenCalled();

  await goTo(200);
  expect(await run(() => actions.loadNewer('r1'))).toBe(true);
  expect(apiMock.history).toHaveBeenLastCalledWith('r1', { from: 248, limit: 50 });
  expect(room().range).toMatchObject({ target: id(200), hasOlder: true, order: ids(150, 346) });

  // A server from before `from` sends the latest page: joining it would leave a hole.
  const before = room();
  const beforeMerge = vi.fn();
  for (const wrong of [page(4_902, 5_000), page(348, 446), [], null as never]) {
    apiMock.history.mockResolvedValueOnce(wrong);
    await expect(run(() => actions.loadNewer('r1', beforeMerge))).rejects.toThrow();
  }
  expect(beforeMerge).not.toHaveBeenCalled();
  apiMock.history.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
  await expect(run(() => actions.loadNewer('r1'))).rejects.toThrow('unavailable');
  expect(room()).toBe(before);
  // It can be asked for again. A page may start with the message before (the two of one forward stay together).
  apiMock.history.mockResolvedValueOnce(page(344, 444));
  expect(await run(() => actions.loadNewer('r1'))).toBe(true);
  expect(room().range!.order).toEqual(ids(150, 444));
});

it('loadNewer and loadOlder join the live list and carry hasMore over', async () => {
  // 130 messages, the latest 60 of them here.
  await start(142, 260);
  await goTo(20);
  expect(room().range).toMatchObject({ hasOlder: false, order: ids(2, 68) });
  expect(data.meta.r1!.hasMore).toBe(true);
  const joining = vi.fn(() => expect(actions.currentRoom('r1')!.range!.order).toEqual(ids(2, 68)));
  expect(await run(() => actions.loadNewer('r1', joining))).toBe(false);
  expect(joining).toHaveBeenCalledTimes(1);
  expect(room().range).toBeUndefined();
  expect(room().order).toEqual(ids(2, 260));
  expect(data.meta.r1!.hasMore).toBe(false);

  // Upwards: before this device caught up, the message gone to is newer than all it has.
  await start(2, 40, 300);
  await goTo(120);
  expect(room().range).toMatchObject({ hasOlder: true, order: ids(70, 168) });
  expect(data.meta.r1!.hasMore).toBe(true);
  const beforeMerge = vi.fn(() => expect(actions.currentRoom('r1')!.range!.order).toEqual(ids(70, 168)));
  expect(await run(() => actions.loadOlder('r1', beforeMerge))).toBe(false);
  expect(apiMock.history).toHaveBeenLastCalledWith('r1', { before: 70, limit: 50 });
  expect(beforeMerge).toHaveBeenCalledTimes(1);
  expect(room().range).toBeUndefined();
  expect(room().order).toEqual(ids(2, 168));
  expect(data.meta.r1!.hasMore).toBe(false);
});

it('goTo just before the live list joins it at once', async () => {
  await start(42, 160);
  expect(await goTo(30)).toBe('found');
  expect(room().range).toBeUndefined();
  expect(room().order).toEqual(ids(2, 160));
  expect(data.meta.r1!.hasMore).toBe(false);
});

it('loadOlder goes on from the older stretch while one is open, up to its first message', async () => {
  await start();
  await goTo(152);
  const live = room().messages;
  expect(await run(() => actions.loadOlder('r1'))).toBe(true);
  expect(apiMock.history).toHaveBeenLastCalledWith('r1', { before: 102, limit: 50 });
  expect(room().range).toMatchObject({ target: id(152), hasOlder: true, order: ids(2, 200) });
  expect(await run(() => actions.loadOlder('r1'))).toBe(false);
  expect(room().range).toMatchObject({ hasOlder: false, order: ids(2, 200) });
  expect(room().messages).toBe(live);
  expect(data.meta.r1!.hasMore).toBe(true);

  // Closed: from the latest messages again.
  act(() => actions.toLatest('r1'));
  expect(await run(() => actions.loadOlder('r1'))).toBe(true);
  expect(apiMock.history).toHaveBeenLastCalledWith('r1', { before: 4_882, limit: 50 });
  expect(room().order).toEqual(ids(4_782, 5_000));

  // The room's first message can have the first number: nothing is asked for.
  apiMock.history.mockResolvedValueOnce([msg(1), ...page(2, 74)]);
  await goTo(50);
  apiMock.history.mockClear();
  expect(room().range!.hasOlder).toBe(true);
  expect(await run(() => actions.loadOlder('r1'))).toBe(false);
  expect(room().range!.hasOlder).toBe(false);
  expect(apiMock.history).not.toHaveBeenCalled();
});

it('a page goes only into the stretch it was asked for', async () => {
  await start();
  const beforeMerge = vi.fn();
  // Asked for above the latest messages, and the reader went far back meanwhile.
  let answer = hang();
  let more = actions.loadOlder('r1', beforeMerge);
  apiMock.history.mockImplementation(server(5_000));
  await goTo(200);
  let before = room();
  await answer(page(4_782, 4_880));
  expect(await more).toBe(false);
  expect(room()).toBe(before);

  // Asked for beside one stretch, and the reader is in another: neither page touches it, and none has failed.
  answer = hang();
  more = actions.loadOlder('r1', beforeMerge);
  let next = actions.loadNewer('r1', beforeMerge);
  apiMock.history.mockImplementation(server(5_000));
  await goTo(2_000);
  before = room();
  await answer(page(50, 148));
  await answer(page(248, 346));
  expect([await more, await next]).toEqual([false, true]);
  expect(room()).toBe(before);

  // Back at the latest messages.
  answer = hang();
  more = actions.loadOlder('r1', beforeMerge);
  next = actions.loadNewer('r1', beforeMerge);
  act(() => actions.toLatest('r1'));
  before = room();
  await answer(page(1_850, 1_948));
  await answer(page(2_048, 2_146));
  expect([await more, await next]).toEqual([false, false]);
  expect(room()).toBe(before);
  expect(beforeMerge).not.toHaveBeenCalled();
});

it('a room that this account is no longer in does not come back with a trip or a page that was on its way', async () => {
  const beforeMerge = vi.fn();
  /** What of the room is here after it was lost while `ask` waited for `late`, its answer. */
  const lostDuring = async <T,>(ask: () => Promise<T>, late: () => void): Promise<T> => {
    let end!: Promise<T>;
    await act(async () => void (end = ask()));
    apiMock.rooms.mockResolvedValue([]);
    await run(() => actions.refreshRooms());
    expect(data.states).toEqual({});
    const out = await run(() => (late(), end));
    expect(data.states).toEqual({});
    expect(data.meta.r1).toMatchObject({ status: 'error' });
    return out;
  };
  const far = () => goTo(200);
  for (const [before, ask, stale, out] of [
    [null, () => actions.goTo('r1', id(200), { beforeMerge }), page(150, 248), 'failed'],
    [null, () => actions.loadOlder('r1', beforeMerge), page(4_782, 4_880), false],
    [far, () => actions.loadOlder('r1', beforeMerge), page(50, 148), false],
    [far, () => actions.loadNewer('r1', beforeMerge), page(248, 346), false],
  ] as const) {
    await start();
    await before?.();
    let answer!: (messages: Message[]) => void;
    apiMock.history.mockImplementation(() => new Promise((ok) => (answer = ok)));
    expect(await lostDuring<unknown>(ask, () => answer(stale))).toBe(out);
  }
  // The page is here, and the originals of its quotes are what it waits for.
  await start();
  await far();
  apiMock.history.mockResolvedValue(page(50, 148).map((m, i) => (i === 5 ? { ...m, replyToId: id(10) } : m)));
  let answer!: (messages: Message[]) => void;
  apiMock.lookup.mockImplementation(() => new Promise((ok) => (answer = ok)));
  expect(await lostDuring(() => actions.loadOlder('r1', beforeMerge), () => answer([msg(10)]))).toBe(false);
  expect(beforeMerge).not.toHaveBeenCalled();
});

it('a page from before the room was loaded again goes nowhere, even beside the same messages', async () => {
  await start();
  const beforeMerge = vi.fn();
  for (const [ask, stale] of [
    [() => actions.loadOlder('r1', beforeMerge), page(50, 148)],
    [() => actions.loadNewer('r1', beforeMerge), page(248, 346)],
  ] as const) {
    await goTo(200);
    const answer = hang();
    const more = ask();
    apiMock.history.mockImplementation(server(5_000));
    await receive({ t: 'reset', roomId: 'r1' });
    expect(room()).toMatchObject({ order: ids(4_902, 5_000) });
    expect(room().range).toBeUndefined();
    await goTo(200);
    const before = room();
    await answer(stale);
    // True only from `loadNewer`: an older stretch is open.
    expect(await more).toBe(stale[0]!.seq === 248);
    expect(room()).toBe(before);
  }
  expect(beforeMerge).not.toHaveBeenCalled();
});

it('loadQuotes: 50 at a time, never twice at once, silent on failure', async () => {
  await start();
  const { messages } = room();
  const answers: { ok(m: Message[]): void; fail(e: Error): void }[] = [];
  apiMock.lookup.mockImplementation(() => new Promise((ok, fail) => answers.push({ ok, fail })));
  const asked = () => apiMock.lookup.mock.calls.map(([, list]) => list);
  const wanted = ids(2, 140);
  const beforeMerge = vi.fn();
  const first = actions.loadQuotes('r1', wanted, beforeMerge);
  const again = actions.loadQuotes('r1', [...wanted, id(142), id(142)], beforeMerge);
  expect(asked()).toEqual([ids(2, 100), ids(102, 140), [id(142)]]);

  await act(async () => {
    answers[0]!.fail(new ApiError(503, 'unavailable'));
    // One is not in the room any more.
    answers[1]!.ok(page(102, 138));
    answers[2]!.ok(null as never);
    await Promise.all([first, again]);
  });
  await settle();
  expect(toasts()).toEqual([]);
  // Only for the one answer that came whole.
  expect(beforeMerge).toHaveBeenCalledTimes(1);
  expect(findMessage(room(), id(120))).toMatchObject({ text: 'ข้อความ 120' });
  expect(findMessage(room(), id(140))).toBeNull();
  // Not known, which is not the same as not there.
  for (const seq of [2, 100, 142]) expect(findMessage(room(), id(seq))).toBeUndefined();
  expect(room().messages).toBe(messages);

  apiMock.lookup.mockResolvedValue([msg(2)]);
  await run(() => actions.loadQuotes('r1', [id(2)]));
  expect(asked().at(-1)).toEqual([id(2)]);
  expect(findMessage(room(), id(2))).toMatchObject({ text: 'ข้อความ 2' });
  await run(() => actions.loadQuotes('r1', []));
  expect(apiMock.lookup).toHaveBeenCalledTimes(4);
});

it('loadQuotes waits for originals that are on their way already, and asks for the rest', async () => {
  await start();
  const answers: ((m: Message[]) => void)[] = [];
  apiMock.lookup.mockImplementation(() => new Promise((ok) => answers.push(ok)));
  void actions.loadQuotes('r1', [id(2)]);
  const here = vi.fn();
  void actions.loadQuotes('r1', [id(2), id(4)]).then(here);
  expect(apiMock.lookup.mock.calls.map(([, list]) => list)).toEqual([[id(2)], [id(4)]]);
  await act(async () => answers[1]!([msg(4)]));
  expect(here).not.toHaveBeenCalled();
  await act(async () => answers[0]!([msg(2)]));
  expect(here).toHaveBeenCalledTimes(1);
});

it.each([
  ['before', () => actions.loadOlder('r1'), page(50, 148), false],
  ['after', () => actions.loadNewer('r1'), page(248, 346), true],
])('a page %s a stretch that is left while the page waits for its originals does not go into the next one', async (_, load, messages, open) => {
  await start();
  await goTo(200);
  let answer!: (m: Message[]) => void;
  apiMock.lookup.mockImplementation(() => new Promise((ok) => (answer = ok)));
  apiMock.history.mockResolvedValueOnce(messages.map((m, i) => (i === 5 ? { ...m, replyToId: id(10) } : m)));
  let done!: Promise<boolean>;
  await act(async () => void (done = load()));
  await goTo(1_000);
  const { range: next, messages: live } = room();
  await act(async () => {
    answer([msg(10)]);
    expect(await done).toBe(open);
  });
  expect(room().range).toBe(next);
  expect(room().messages).toBe(live);
  // What it asked for is known all the same.
  expect(findMessage(room(), id(10))).toMatchObject({ text: 'ข้อความ 10' });
});

it('originals a page did not get are left to the next connection by its quotes, unless that one is here already or the page went nowhere', async () => {
  await start();
  const asked = () => apiMock.lookup.mock.calls.length;
  apiMock.lookup.mockRejectedValue(new ApiError(503, 'unavailable'));
  /** A page with a quote of message `seq`; `meanwhile`: once that was asked for, and before the page joins. */
  const load = async (seq: number, meanwhile?: () => Promise<unknown>) => {
    const { range: old, order } = room();
    const first = Number((old?.order ?? order)[0]!.slice('r1-m'.length));
    apiMock.history.mockResolvedValueOnce(page(first - 100, first - 2).map((m, i) => (i === 5 ? { ...m, replyToId: id(seq) } : m)));
    let rested!: () => void;
    const rest = new Promise<void>((ok) => (rested = ok));
    let joined!: Promise<boolean>;
    await act(async () => void (joined = actions.loadOlder('r1', undefined, () => rest)));
    await meanwhile?.();
    await run(() => (rested(), joined));
  };
  const quotesAsk = (seq: number) => run(() => actions.loadQuotes('r1', [id(seq)]));

  await load(10);
  await quotesAsk(10);
  expect(asked()).toBe(1);
  // What is missing has changed.
  await quotesAsk(10);
  expect(asked()).toBe(2);

  // The next connection opened while the page waited.
  await load(12, async () => {
    await drop();
    await settle();
    await connect();
  });
  expect(asked()).toBe(3);
  await quotesAsk(12);
  expect(asked()).toBe(4);

  // The reader had left the stretch when it came.
  await goTo(2_000);
  await load(14, () => goTo(4_990));
  expect(asked()).toBe(5);
  await quotesAsk(14);
  expect(asked()).toBe(6);
});

it('loadQuotes: an answer from before the room was loaded again is dropped, and does not hold up a new one', async () => {
  await start();
  const answers: ((m: Message[]) => void)[] = [];
  apiMock.lookup.mockImplementation(() => new Promise((ok) => answers.push(ok)));
  const old = actions.loadQuotes('r1', [id(2)]);
  await receive({ t: 'reset', roomId: 'r1' });
  const fresh = actions.loadQuotes('r1', [id(2)]);
  expect(answers).toHaveLength(2);
  await act(async () => {
    answers[0]!([msg(2, { text: 'ก่อนกู้คืน' })]);
    await old;
  });
  expect(room().quotes).toBeUndefined();
  await act(async () => {
    answers[1]!([msg(2)]);
    await fresh;
  });
  expect(findMessage(room(), id(2))).toMatchObject({ text: 'ข้อความ 2' });
});

it('keepQuote outlives the older stretch; neither it nor toLatest makes a room that is not here', async () => {
  await start();
  await goTo(200);
  act(() => actions.keepQuote('r1', id(202)));
  act(() => actions.toLatest('r1'));
  expect(room().range).toBeUndefined();
  expect(findMessage(room(), id(202))).toMatchObject({ text: 'ข้อความ 202' });
  expect(findMessage(room(), id(204))).toBeUndefined();
  act(() => {
    actions.keepQuote('r9', id(202));
    actions.toLatest('r9');
  });
  await run(() => actions.loadQuotes('r9', [id(202)]));
  expect(await run(() => actions.goTo('r9', id(202)))).toBe('failed');
  expect(Object.keys(data.states)).toEqual(['r1']);
});

it('the requests: a page by id or onwards, the originals, and a search whose words are not in the address', async () => {
  const { api } = await vi.importActual<typeof import('@/client/api')>('@/client/api');
  const sent = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => Response.json([]));
  vi.stubGlobal('fetch', sent);
  const { signal } = new AbortController();
  await api.history('r1', { aroundId: 'a&b', limit: 50 }, signal);
  await api.history('r1', { from: 248, limit: 50 });
  await api.history('r1');
  await api.lookup('r1', ['a', 'b']);
  await api.search('r1', 'ประชุม domain', undefined, signal);
  await api.search('r1', 'ประชุม domain', 120, signal);
  expect(sent.mock.calls.map(([url, { method, body }]) => [method, url, body && JSON.parse(body as string)])).toEqual([
    ['GET', '/api/rooms/r1/messages?aroundId=a%26b&limit=50', undefined],
    ['GET', '/api/rooms/r1/messages?from=248&limit=50', undefined],
    ['GET', '/api/rooms/r1/messages', undefined],
    ['POST', '/api/rooms/r1/messages/lookup', { ids: ['a', 'b'] }],
    ['POST', '/api/rooms/r1/search', { q: 'ประชุม domain' }],
    ['POST', '/api/rooms/r1/search', { q: 'ประชุม domain', before: 120 }],
  ]);
  expect([0, 4, 5].map((i) => sent.mock.calls[i]![1].signal)).toEqual([signal, signal, signal]);
});
