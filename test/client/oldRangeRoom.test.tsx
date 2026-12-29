import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Message, RoomEvent } from '@/shared/protocol';
import { apiMock, byRole, choose, click, connect, contentHeight, drop, event, FakeWS, frames, held, list, msg, nav, openMenu, openRoom, pinsOf, range, reads, receive, resizeHeader, ROW, scroller, settle, summary, text, toasts, topOf, VIEW } from './roomHarness';
import { ApiError, type HistoryQuery } from '@/client/api';
import { openAccountDb } from '@/client/local/db';
import { getThumb } from '@/client/local/thumbs';
import { toast } from '@/client/ui/toast';

const [FROM, TO] = [4_941, 5_000];
const id = (seq: number) => `r1-m${seq}`;
const photo = (name: string) => ({ id: name, kind: 'image' as const, mime: 'image/jpeg', size: 1, name: null, width: 10, height: 10, durationMs: null, placeholder: null, hasThumb: true });
const picture = (name: string): Partial<Message> => ({ type: 'attachment', attachments: [photo(name)], attachmentIds: [name] });

/** What the server's room holds: messages 1 to `newest`, these ones other than plain words of Mint's. */
const server: { newest: number; special: Record<number, Partial<Message>> } = { newest: TO, special: {} };
const at = (seq: number) => msg(seq, server.special[seq]);
const answer = async (_: string, q: HistoryQuery): Promise<Message[]> => {
  const { newest } = server;
  if (q.aroundId !== undefined) {
    const seq = Number(q.aroundId.slice('r1-m'.length));
    if (seq > newest) throw new ApiError(404, 'not_found');
    return range(Math.max(1, seq - 25), Math.min(newest, seq + 24)).map(at);
  }
  if (q.from !== undefined) return range(q.from, Math.min(newest, q.from + 49)).map(at);
  const before = q.before ?? newest + 1;
  return range(Math.max(1, before - 50), before - 1).map(at);
};
/** From now on history answers only when it is told to, each request in turn. */
function hang() {
  const waiting: { go(): void; fail(error: Error): void }[] = [];
  apiMock.history.mockImplementation((r, q) => new Promise((ok, fail) => waiting.push({ go: () => ok(answer(r, q)), fail })));
  return {
    release: (turn = 0) => act(async () => waiting.splice(turn, 1)[0]!.go()),
    refuse: (error: Error) => act(async () => waiting.shift()!.fail(error)),
  };
}
beforeEach(() => {
  Object.assign(server, { newest: TO, special: {} });
  apiMock.history.mockImplementation(answer);
});
afterEach(() => vi.restoreAllMocks());

/** The latest messages, all read, `TO` replying to `to` (and `special` as the server has them). */
const room = (to: number, special: Record<number, Partial<Message>> = {}) => {
  Object.assign(server.special, special, { [TO]: { replyToId: id(to) } });
  return held(range(FROM, TO).map(at));
};
const quoteOf = (seq: number) => document.querySelector(`[data-msg-id="${id(seq)}"] button`)!;
const tapQuote = async (seq = TO) => {
  await click(quoteOf(seq));
  await frames();
};
const shows = (seq: number) => document.getElementById(`msg-${id(seq)}`) !== null;
const ringed = () => [...document.querySelectorAll('[data-msg-id]')].filter((el) => el.className.includes('ring-ink ring-offset-2')).map((el) => el.getAttribute('data-msg-id'));
const MIDDLE = (VIEW - ROW) / 2;
const latest = () => byRole('button', /^ไปข้อความล่าสุด/)[0];
const end = () => contentHeight() - VIEW;
const scrollTo = (top: number) =>
  act(async () => {
    scroller()!.scrollTop = top;
    scroller()!.dispatchEvent(new Event('scroll'));
  });
/** The browser itself has no network; `drop` alone is the socket, which is on its way back. */
const goOffline = async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await act(async () => void window.dispatchEvent(new Event('offline')));
  await drop();
};
const hideToasts = async () => {
  await act(async () => void toast.dismiss());
  await settle(1_000);
  expect(toasts()).toEqual([]);
};
const created = (seq: number, over: Partial<Message> = {}): RoomEvent => ({ cursor: seq, kind: 'message.created', message: msg(seq, over) });
const sent = () => FakeWS.last.sent.filter((s) => s !== 'ping').map((s) => JSON.parse(s) as { t: string; id?: string; text?: string; seq?: number });
const type = (value: string) =>
  act(async () => {
    const field = document.querySelector<HTMLTextAreaElement>('#composer')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = async () => {
  await act(async () => void document.querySelector('#composer')!.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await settle(50);
};
const platforms = [['Safari', false], ['Chrome, which anchors the list itself', true]] as const;

it('a tapped quote far back opens there, centred and ringed, in one request', async () => {
  await openRoom(room(1_200));
  await click(quoteOf(TO));
  // Already in the middle the first time it is drawn: nothing shows somewhere else before that.
  expect(topOf(id(1_200))).toBe(MIDDLE);
  await frames();
  expect(topOf(id(1_200))).toBe(MIDDLE);
  expect(ringed()).toEqual([id(1_200)]);
  expect(apiMock.history.mock.calls).toEqual([['r1', { aroundId: id(1_200), limit: 50 }, expect.any(AbortSignal)]]);
  expect([shows(1_175), shows(1_224), shows(TO)]).toEqual([true, true, false]);
  expect(latest()!.textContent).toBe('ไปข้อความล่าสุด');
  // Older messages can be asked for, as in the room itself.
  expect(byRole('button', 'โหลดข้อความเก่า')).toHaveLength(1);
  await settle(5_000);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
  expect(ringed()).toEqual([]);
});

it.each(platforms)('scrolling up and down loads on, keeps the row in place and never runs away (%s)', async (_, anchoring) => {
  list.anchoring = anchoring;
  await openRoom(room(1_200));
  await tapQuote();
  apiMock.history.mockClear();
  let load = hang();
  await scrollTo(20);
  await scrollTo(10);
  expect(apiMock.history.mock.calls).toEqual([['r1', { before: 1_175, limit: 50 }]]);
  let top = topOf(id(1_180));
  await load.release();
  expect([shows(1_125), shows(1_224)]).toEqual([true, true]);
  expect(topOf(id(1_180))).toBe(top);

  // Not before the end is near, then once.
  load = hang();
  await scrollTo(end() - 300);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
  await scrollTo(end() - 299);
  await scrollTo(end());
  expect(apiMock.history).toHaveBeenCalledTimes(2);
  expect(apiMock.history).toHaveBeenLastCalledWith('r1', { from: 1_224, limit: 50 });
  top = topOf(id(1_220));
  await load.release();
  expect(topOf(id(1_220))).toBe(top);
  expect([shows(1_125), shows(1_273), shows(1_274)]).toEqual([true, true, false]);
  await settle(5_000);
  expect(apiMock.history).toHaveBeenCalledTimes(2);
  expect(topOf(id(1_220))).toBe(top);
});

it.each(platforms)('reaching the latest messages is the room again, without a jump (%s)', async (_, anchoring) => {
  list.anchoring = anchoring;
  await openRoom(room(4_900));
  await tapQuote();
  expect(shows(FROM)).toBe(false);
  await scrollTo(end());
  await settle(50);
  // 4,875 to 5,000, with none missing and none twice.
  expect([...document.querySelectorAll('[data-msg-id]')].map((el) => el.getAttribute('data-msg-id'))).toEqual(range(4_875, TO).map(id));
  expect(topOf(id(4_924))).toBe(VIEW - ROW);
  expect(latest()).toBeUndefined();
  expect(byRole('button', 'เลื่อนลงล่างสุด')).toHaveLength(1);
  expect(apiMock.history).toHaveBeenCalledTimes(2);
  await scrollTo(end());
  await event(created(5_001));
  expect(list.scrollTop).toBe(end());
  expect(shows(5_001)).toBe(true);
});

it.each(platforms)('a stretch newer than what this device has joins it upwards, rows above and below, without a jump (%s)', async (_, anchoring) => {
  // The server left the room out of its answer: 200 messages this device was not told of.
  server.newest = 5_200;
  await openRoom(room(5_050), { connecting: true });
  await settle(3_500);
  list.anchoring = anchoring;
  await tapQuote();
  expect([shows(5_025), shows(TO)]).toEqual([true, false]);
  await scrollTo(20);
  const top = topOf(id(5_030));
  await settle(50);
  expect([shows(FROM), shows(4_975), shows(5_074)]).toEqual([true, true, true]);
  expect(topOf(id(5_030))).toBe(top);
  expect(latest()).toBeUndefined();
});

it('Safari: an older page waits while the list comes back from past its top, and then joins without moving the row', async () => {
  await openRoom(room(1_200));
  const load = hang();
  /** Safari itself moves the list, and tells so. */
  const bounce = (top: number) =>
    act(async () => {
      list.scrollTop = top;
      scroller()!.dispatchEvent(new Event('scroll'));
      for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
    });
  await bounce(-120);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
  await load.release();
  for (const top of [-60, -20, -4, -1, 0]) {
    await bounce(top);
    expect(shows(4_891)).toBe(false);
  }
  const top = topOf(id(FROM));
  await frames();
  await frames();
  expect(shows(4_891)).toBe(true);
  expect(topOf(id(FROM))).toBe(top);

  // Pulled past it only while the page's originals were on their way, and no scroll has told of it yet.
  server.special[4_850] = { replyToId: id(300) };
  let originals!: (m: Message[]) => void;
  apiMock.lookup.mockImplementation(() => new Promise((ok) => (originals = ok)));
  await bounce(20);
  await load.release();
  list.scrollTop = -90;
  await act(async () => originals([at(300)]));
  expect(shows(4_841)).toBe(false);
  await bounce(0);
  await frames();
  await frames();
  expect(shows(4_841)).toBe(true);

  // Back at 0 already, it can still move by less than a pixel.
  await bounce(-5);
  await bounce(0);
  await load.release();
  expect(shows(4_791)).toBe(false);
  await frames();
  await frames();
  expect(shows(4_791)).toBe(true);

  // A finger that keeps it down there holds the page up only for a while.
  await bounce(-80);
  await load.release();
  await settle(1_000);
  expect(shows(4_741)).toBe(false);
  await settle(1_000);
  expect(shows(4_741)).toBe(true);
});

it('a target just above what is loaded joins at once', async () => {
  await openRoom(room(4_930));
  await click(quoteOf(TO));
  expect(topOf(id(4_930))).toBe(MIDDLE);
  await frames();
  expect(ringed()).toEqual([id(4_930)]);
  expect(latest()).toBeUndefined();
  expect([shows(4_905), shows(TO)]).toEqual([true, true]);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
});

it('the end of an old stretch is not the end of the room: nothing keeps the reader at it', async () => {
  await openRoom(room(1_200));
  await tapQuote();
  // Mint writes, and I do on another device.
  await event(created(5_001));
  await event(created(5_002, { senderId: 'me' }));
  expect(topOf(id(1_200))).toBe(MIDDLE);
  hang();
  await scrollTo(end());
  const top = topOf(id(1_220));
  await event(created(5_003));
  expect(topOf(id(1_220))).toBe(top);
  // A bar comes under the header, and goes.
  await resizeHeader(64);
  expect(topOf(id(1_220))).toBe(top);
  await resizeHeader(-64);
  expect(topOf(id(1_220))).toBe(top);
  expect(latest()!.getAttribute('aria-label')).toBe('ไปข้อความล่าสุด มีข้อความใหม่ 2 ข้อความ');
});

it('an older page that comes with the message gone to leaves it in the middle', async () => {
  await openRoom(room(4_930));
  const waiting: (() => void)[] = [];
  apiMock.history.mockImplementation((r, q) => new Promise((ok) => waiting.push(() => ok(answer(r, q)))));
  await scrollTo(10);
  await click(quoteOf(TO));
  const [older, trip] = waiting;
  await act(async () => {
    trip!();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    older!();
  });
  expect([shows(4_891), shows(4_905)]).toEqual([true, true]);
  expect(topOf(id(4_930))).toBe(MIDDLE);
});

it('new messages wait on the button, delivered and not read', async () => {
  await openRoom(room(1_200));
  await tapQuote();
  for (const seq of [5_001, 5_002]) await event(created(seq));
  await settle();
  expect(latest()!.getAttribute('aria-label')).toBe('ไปข้อความล่าสุด มีข้อความใหม่ 2 ข้อความ');
  expect(topOf(id(1_200))).toBe(MIDDLE);
  expect(shows(5_001)).toBe(false);
  expect(sent()).toContainEqual({ t: 'delivered', roomId: 'r1', seq: 5_002 });
  await scrollTo(list.scrollTop + 100);
  await settle();
  expect(reads()).toEqual([]);

  await click(latest()!);
  expect(list.scrollTop).toBe(end());
  expect([shows(5_002), shows(1_200)]).toEqual([true, false]);
  expect(latest()).toBeUndefined();
  await settle();
  // The last row of this fake list is under the composer.
  expect(reads()).toEqual([5_001]);
});

it('going into unread messages that were not loaded reads none', async () => {
  const state = room(4_800);
  state.members.me = { lastReadSeq: 4_700, lastDeliveredSeq: TO };
  // Opened behind another window: nothing is read before the visit.
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await openRoom(state);
  visibility.mockReturnValue('visible');
  await tapQuote();
  expect(topOf(id(4_800))).toBe(MIDDLE);
  await scrollTo(list.scrollTop + 200);
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await settle();
  expect(reads()).toEqual([]);
  await click(latest()!);
  await settle();
  expect(reads()).toEqual([TO - 1]);
});

it('catching up while far ahead of what is loaded reads none of it', async () => {
  server.newest = 5_110;
  await openRoom(room(5_050), { connecting: true });
  await settle(3_500);
  await tapQuote();
  // The rows on screen are now among the latest messages too.
  await event(...range(5_001, 5_110).map((seq) => created(seq)));
  await settle();
  expect(topOf(id(5_050))).toBe(MIDDLE);
  expect(latest()!.getAttribute('aria-label')).toBe('ไปข้อความล่าสุด มีข้อความใหม่ 110 ข้อความ');
  expect(reads()).toEqual([]);
  await click(latest()!);
  expect(list.scrollTop).toBe(end());
  expect(shows(5_110)).toBe(true);
});

it('the button gives up a trip that is still on its way', async () => {
  await openRoom(room(1_200, { 1_200: { replyToId: id(300) } }));
  await tapQuote();
  const load = hang();
  await tapQuote(1_200);
  await click(latest()!);
  await load.release();
  await frames();
  expect(list.scrollTop).toBe(end());
  expect([shows(TO), shows(300)]).toEqual([true, false]);
  expect(toasts()).toEqual([]);
});

it('so does the scroll-down button at the latest messages', async () => {
  await openRoom(room(1_200, { [TO - 1]: { replyToId: id(300) } }));
  const load = hang();
  await tapQuote();
  await scrollTo(end() - VIEW - ROW);
  await click(byRole('button', 'เลื่อนลงล่างสุด')[0]!);
  await load.release();
  await frames();
  await settle(50);
  expect([shows(TO), shows(1_200)]).toEqual([true, false]);
  expect(list.scrollTop).toBe(end());
  expect(ringed()).toEqual([]);
  expect(toasts()).toEqual([]);
  // The next trip is not held up by the one that was given up.
  apiMock.history.mockImplementation(answer);
  await tapQuote(TO - 1);
  expect(topOf(id(300))).toBe(MIDDLE);
});

it('sending from there goes to the end; my own pending message is there', async () => {
  await openRoom(room(1_200));
  await tapQuote();
  await type('ถึงแล้ว');
  await submit();
  expect(latest()).toBeUndefined();
  expect(list.scrollTop).toBe(end());
  expect(shows(TO)).toBe(true);
  const mine = sent().find((f) => f.t === 'send')!;
  expect(document.querySelector(`[data-msg-id="${mine.id}"]`)!.textContent).toContain('ถึงแล้ว');
  expect(text()).toContain('กำลังส่ง');
});

it('a reply from there shows what it replies to, and goes to the end once sent', async () => {
  await openRoom(room(1_200));
  await tapQuote();
  await openMenu(id(1_201));
  await choose('ตอบกลับ');
  expect(topOf(id(1_200))).toBe(MIDDLE);
  expect(document.querySelector('#composer')!.closest('form')!.textContent).toContain('ข้อความ 1201');
  await type('ตามนี้');
  await submit();
  expect(sent().find((f) => f.t === 'send')).toMatchObject({ text: 'ตามนี้', replyToId: id(1_201) });
  expect(list.scrollTop).toBe(end());
});

it('menu, edit, unsend, pin, forward and pictures work on a message there', async () => {
  const state = { ...room(1_200, { 1_201: { senderId: 'me' }, 1_199: picture('old-a'), 1_205: picture('old-b'), 4_990: picture('new') }), pins: { version: 0, items: [], copies: {} } };
  await openRoom(state);
  await tapQuote();
  expect((await openMenu(id(1_201))).slice(-6)).toEqual(['ตอบกลับ', 'ส่งต่อ', 'คัดลอก', 'ปักหมุด', 'แก้ไข', 'ยกเลิกส่ง']);
  await choose('แก้ไข');
  await type('แก้แล้ว');
  await submit();
  expect(sent().at(-1)).toEqual({ t: 'edit', roomId: 'r1', id: id(1_201), text: 'แก้แล้ว' });
  await receive({ t: 'ack', id: id(1_201), seq: 1_201, createdAt: 1 });
  await event({ cursor: 5_001, kind: 'message.edited', id: id(1_201), text: 'แก้แล้ว', entities: [], editedAt: 9 });
  expect(document.querySelector(`[data-msg-id="${id(1_201)}"]`)!.textContent).toContain('แก้แล้ว');

  apiMock.pin.mockResolvedValue(pinsOf(5_002, [at(1_201), 'me']));
  await openMenu(id(1_201));
  await choose('ปักหมุด');
  expect(apiMock.pin.mock.calls).toEqual([['r1', id(1_201), undefined]]);

  await openMenu(id(1_201));
  await choose('ยกเลิกส่ง');
  await click(byRole('button', 'ยกเลิกส่ง').at(-1)!);
  await settle(700);
  expect(sent().at(-1)).toEqual({ t: 'unsend', roomId: 'r1', id: id(1_201) });
  // Mint's too: changed and taken back while I look at it.
  await event({ cursor: 5_002, kind: 'message.deleted', id: id(1_201), deletedAt: 9 });
  await event({ cursor: 5_003, kind: 'message.edited', id: id(1_200), text: 'ใหม่จาก Mint', entities: [], editedAt: 9 });
  expect(document.querySelector(`[data-msg-id="${id(1_201)}"]`)!.textContent).toContain('ยกเลิกข้อความแล้ว');
  expect(document.querySelector(`[data-msg-id="${id(1_200)}"]`)!.textContent).toContain('ใหม่จาก Mint');

  const top = topOf(id(1_200));
  await openMenu(id(1_200));
  await choose('ส่งต่อ');
  const dialog = () => document.querySelector('dialog[aria-label="ส่งต่อ"]');
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
  expect(dialog()!.textContent).toContain('ใหม่จาก Mint');
  // Taken back under the dialog: it closes, and says why.
  await event({ cursor: 5_004, kind: 'message.deleted', id: id(1_200), deletedAt: 9 });
  await settle(700);
  expect(dialog()).toBeNull();
  expect(toasts()).toContain('ข้อความนี้ถูกยกเลิกการส่งแล้ว');

  await click(document.querySelector('[data-attachment-id="old-a"]')!);
  await settle(50);
  const viewer = () => document.querySelector<HTMLElement>('[aria-label="ดูรูปและวิดีโอ"]');
  // The pictures of the stretch on screen, not those of the latest messages.
  expect(viewer()!.textContent).toContain('1 / 2');
  await click(viewer()!.querySelector('[aria-label="ปิด"]')!);
  await settle(700);
  expect(viewer()).toBeNull();
  expect(topOf(id(1_200))).toBe(top);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
});

it('a reaction there that fails says what was being done', async () => {
  const reactions = { version: 2, items: [{ userId: 'me', emoji: '👍', at: 1, order: 1 }] };
  apiMock.reactions.mockRejectedValue(new ApiError(403, 'forbidden'));
  await openRoom(room(1_200, { 1_200: { reactions } }));
  await tapQuote();
  await openMenu(id(1_200));
  await click(byRole('menuitem', '❤️')[0]!);
  await settle(700);
  expect(apiMock.reactions).toHaveBeenCalledWith('r1', id(1_200), { emoji: '❤️', active: true });
  expect(toasts()).toEqual(['เปลี่ยนรีแอคชันไม่สำเร็จ']);
});

it('a page that fails says so once and can be asked again', async () => {
  await openRoom(room(1_200));
  await tapQuote();
  apiMock.history.mockClear();
  apiMock.history.mockRejectedValue(new ApiError(503, 'unavailable'));
  await scrollTo(end());
  await settle(50);
  for (const up of [30, 0, 50]) await scrollTo(end() - up);
  await settle();
  expect(apiMock.history).toHaveBeenCalledTimes(1);
  expect(toasts()).toEqual(['โหลดข้อความถัดไปไม่สำเร็จ']);
  apiMock.history.mockImplementation(answer);
  await click(byRole('button', 'ลองใหม่')[0]!);
  await settle(50);
  expect(shows(1_273)).toBe(true);
  // From then on by itself again.
  await scrollTo(end());
  await settle(50);
  expect(shows(1_322)).toBe(true);
  expect(apiMock.history).toHaveBeenCalledTimes(3);
});

it('a retry that fails too says so again', async () => {
  await openRoom(room(1_200));
  await tapQuote();
  apiMock.history.mockRejectedValue(new TypeError('network'));
  await scrollTo(end());
  await settle(50);
  await click(byRole('button', 'ลองใหม่')[0]!);
  await settle(1_000);
  expect(apiMock.history).toHaveBeenCalledTimes(3);
  expect(toasts()).toEqual(['โหลดข้อความถัดไปไม่สำเร็จ']);
  expect(byRole('button', 'ลองใหม่')).toHaveLength(1);
});

it('a page that failed is asked for again when the reader comes back to the end, and never while staying there', async () => {
  await openRoom(room(1_200));
  await tapQuote();
  apiMock.history.mockClear();
  apiMock.history.mockRejectedValue(new ApiError(503, 'unavailable'));
  await scrollTo(end());
  await settle(50);
  await hideToasts();
  for (const up of [299, 100, 0]) await scrollTo(end() - up);
  await settle(5_000);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
  // Away from the end, which asks for nothing itself, and back.
  await scrollTo(end() - 300);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
  await scrollTo(end() - 200);
  await settle(50);
  for (const up of [100, 0]) await scrollTo(end() - up);
  expect(apiMock.history).toHaveBeenCalledTimes(2);
  // One toast, however often.
  await scrollTo(end() - 400);
  await scrollTo(end());
  await settle(50);
  expect(apiMock.history).toHaveBeenCalledTimes(3);
  expect(toasts()).toEqual(['โหลดข้อความถัดไปไม่สำเร็จ']);
  apiMock.history.mockImplementation(answer);
  await scrollTo(end() - 400);
  await scrollTo(end());
  await settle(50);
  expect(shows(1_273)).toBe(true);
});

it.each([
  ['below', () => end(), { from: 1_224, limit: 50 }, 1_273],
  ['above', () => 0, { before: 1_175, limit: 50 }, 1_125],
])('a page %s that failed offline is asked for again on the first scroll after the connection is back', async (_, edge, query, loaded) => {
  await openRoom(room(1_200));
  await tapQuote();
  await goOffline();
  apiMock.history.mockRejectedValue(new TypeError('network'));
  await scrollTo(edge());
  await settle(50);
  expect(toasts()).toHaveLength(1);
  await hideToasts();
  apiMock.history.mockReset().mockImplementation(answer);
  await scrollTo(Math.abs(edge() - 20));
  expect(apiMock.history).not.toHaveBeenCalled();

  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  await act(async () => void window.dispatchEvent(new Event('online')));
  await settle();
  await connect();
  await receive({ t: 'events', roomId: 'r1', events: [] });
  await settle();
  // Not by itself.
  expect(apiMock.history).not.toHaveBeenCalled();
  await scrollTo(edge());
  await settle(50);
  expect(apiMock.history.mock.calls).toEqual([['r1', query]]);
  expect(shows(loaded)).toBe(true);
});

it('above, a page that failed waits for the button while the connection stays', async () => {
  await openRoom(room(1_200));
  await tapQuote();
  apiMock.history.mockClear();
  apiMock.history.mockRejectedValue(new ApiError(503, 'unavailable'));
  await scrollTo(0);
  await settle(50);
  await hideToasts();
  await scrollTo(500);
  await scrollTo(0);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
  apiMock.history.mockImplementation(answer);
  await click(byRole('button', 'โหลดข้อความเก่า')[0]!);
  await settle(50);
  expect(shows(1_125)).toBe(true);
});

it('a page that comes after one that failed takes the toast of it away, and no other', async () => {
  await openRoom(room(1_200));
  await tapQuote();
  const failed = { older: 'โหลดข้อความเก่าไม่สำเร็จ', newer: 'โหลดข้อความถัดไปไม่สำเร็จ' };
  apiMock.history.mockRejectedValue(new ApiError(503, 'unavailable'));
  await scrollTo(0);
  await scrollTo(end());
  await settle(1_000);
  expect(toasts().sort()).toEqual([failed.older, failed.newer].sort());
  // Below: away from the end and back to it.
  apiMock.history.mockImplementation(answer);
  await scrollTo(end() - 400);
  await scrollTo(end());
  await settle(1_000);
  expect(shows(1_273)).toBe(true);
  expect(toasts()).toEqual([failed.older]);
  // Above: the connection came back.
  await drop();
  await settle();
  await connect();
  await receive({ t: 'events', roomId: 'r1', events: [] });
  await settle();
  await scrollTo(0);
  await settle(1_000);
  expect(shows(1_125)).toBe(true);
  expect(toasts()).toEqual([]);
});

it('a page of a stretch the reader left leaves the toast of the one that shows', async () => {
  await openRoom(room(1_200));
  const load = hang();
  await scrollTo(0);
  await tapQuote();
  const [older, trip] = [0, 1];
  await load.release(trip);
  expect(shows(1_200)).toBe(true);
  apiMock.history.mockRejectedValue(new ApiError(503, 'unavailable'));
  await scrollTo(10);
  await settle(1_000);
  expect(toasts()).toEqual(['โหลดข้อความเก่าไม่สำเร็จ']);
  await load.release(older);
  await settle(1_000);
  expect(toasts()).toEqual(['โหลดข้อความเก่าไม่สำเร็จ']);
});

it('a page the reader no longer waits for says nothing when it fails, and does not hold up the next one', async () => {
  await openRoom(room(1_200));
  let fail!: (error: Error) => void;
  apiMock.history.mockImplementation((r, q) => (q.before === FROM ? new Promise((_, no) => (fail = no)) : answer(r, q)));
  await scrollTo(0);
  await tapQuote();
  await scrollTo(10);
  await settle(50);
  expect(shows(1_125)).toBe(true);
  await act(async () => fail(new ApiError(503, 'unavailable')));
  await settle(50);
  expect(toasts()).toEqual([]);
});

it.each(platforms)('a page that lands on the way does not move the reader (%s)', async (_, anchoring) => {
  list.anchoring = anchoring;
  await openRoom(room(1_200));
  const load = hang();
  await scrollTo(10);
  await tapQuote();
  const top = topOf(id(FROM + 1));
  await load.release();
  expect(shows(FROM - 50)).toBe(true);
  expect(topOf(id(FROM + 1))).toBe(top);
  await load.release();
  expect(topOf(id(1_200))).toBe(MIDDLE);
});

it('why a trip ended: missing, failed, slow, offline, left', async () => {
  const failed = 'ไปที่ข้อความนี้ไม่สำเร็จ ลองอีกครั้ง';
  await openRoom(room(1_200), { summaries: [summary('r1', TO), summary('r2', 5)], states: { r2: held(range(1, 5).map((s) => msg(s, {}, 'r2'))) } });
  const before = list.scrollTop;
  const told = async (...words: string[]) => {
    expect(toasts()).toEqual(words);
    expect(list.scrollTop).toBe(before);
    expect(latest()).toBeUndefined();
    await hideToasts();
  };
  apiMock.history.mockRejectedValueOnce(new ApiError(404, 'not_found'));
  await tapQuote();
  await told('ไม่พบข้อความต้นทาง');
  apiMock.history.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
  await tapQuote();
  await told(failed);

  const load = hang();
  await tapQuote();
  await settle(9_900);
  expect(toasts()).toEqual([]);
  await settle(100);
  await load.release(); // too late: it changes nothing
  await told(failed);

  // Another tap on the way asks for nothing more; leaving the room says nothing.
  apiMock.history.mockClear();
  await tapQuote();
  await tapQuote();
  expect(apiMock.history).toHaveBeenCalledTimes(1);
  await act(async () => nav.push({ name: 'room', roomId: 'r2' }));
  await settle(11_000);
  expect(toasts()).toEqual([]);
  await load.release();
  await settle(50);
  expect(toasts()).toEqual([]);
  expect(latest()).toBeUndefined();
});

it('offline: a message that is not loaded is not asked for; one that is, is gone to', async () => {
  await openRoom(room(1_200, { 4_999: { replyToId: id(4_950) } }));
  await goOffline();
  await tapQuote();
  expect(toasts()).toEqual(['ไปที่ข้อความนี้ไม่สำเร็จ ลองอีกครั้ง']);
  expect(apiMock.history).not.toHaveBeenCalled();
  await tapQuote(4_999);
  expect(topOf(id(4_950))).toBe(MIDDLE);
  expect(ringed()).toEqual([id(4_950)]);
});

it('with the socket down for a moment a quote is still gone to: that takes no socket', async () => {
  await openRoom(room(1_200));
  await drop();
  await tapQuote();
  expect(topOf(id(1_200))).toBe(MIDDLE);
  expect(ringed()).toEqual([id(1_200)]);
  expect(toasts()).toEqual([]);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
});

it('a pin pressed while a quote is on its way, the socket down: one trip at a time, and no sheet over it', async () => {
  await openRoom({ ...room(1_200), pins: { version: TO, ...(({ pins: items, messages: [m] }) => ({ items, copies: { [m!.id]: { ...m!, status: 'sent' as const } } }))(pinsOf(TO, msg(700))) } });
  await drop();
  const load = hang();
  await tapQuote();
  await click(document.querySelector('[data-pinned-bar]')!);
  await settle(50);
  expect(document.querySelector('[data-pinned-sheet]')).toBeNull();
  await load.release();
  expect(topOf(id(1_200))).toBe(MIDDLE);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
});

it('offline while there: what is on screen can still be read, and gone back from', async () => {
  await openRoom(room(1_200));
  await tapQuote();
  await goOffline();
  await settle();
  expect(topOf(id(1_200))).toBe(MIDDLE);
  await click(latest()!);
  expect(list.scrollTop).toBe(end());
  expect(shows(TO)).toBe(true);
});

it('from there to one of the latest messages: it opens in the middle of the room itself', async () => {
  await openRoom({ ...room(1_200), pins: { version: TO, items: pinsOf(TO, msg(4_960)).pins, copies: {} } });
  await tapQuote();
  await click(document.querySelector('[data-pinned-bar]')!);
  expect(topOf(id(4_960))).toBe(MIDDLE);
  await frames();
  expect(ringed()).toEqual([id(4_960)]);
  expect(latest()).toBeUndefined();
  expect(apiMock.history).toHaveBeenCalledTimes(1);
});

it('a reset while there shows the latest messages', async () => {
  await openRoom(room(1_200));
  // One of mine that got no answer yet: it stays the last one through it all.
  await type('ยังไม่ถึง');
  await submit();
  await tapQuote();
  const load = hang();
  await receive({ t: 'reset', roomId: 'r1' });
  await settle(50);
  expect(shows(1_200)).toBe(false);
  await load.release();
  await settle(50);
  expect([shows(1_200), shows(4_951), shows(TO)]).toEqual([false, true, true]);
  expect(text()).toContain('ยังไม่ถึง');
  expect(latest()).toBeUndefined();
  expect(list.scrollTop).toBe(end());
});

it('the chats list still shows the latest message', async () => {
  // Not read since long before the message gone to: anything of that stretch among the latest messages would be counted.
  const state = room(1_200);
  state.members.me = { lastReadSeq: 1_100, lastDeliveredSeq: TO };
  // Opened behind another window, so that nothing is read.
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await openRoom(state);
  const row = () => [...document.querySelectorAll('[hidden] [aria-label]')].map((el) => el.getAttribute('aria-label')!).find((label) => label.startsWith('Mint'));
  const before = row();
  expect(before).toContain(`ยังไม่อ่าน 60 ข้อความ, ข้อความ ${TO}, `);
  await tapQuote();
  await scrollTo(20);
  await settle(50);
  await scrollTo(end());
  await settle(50);
  expect([shows(1_125), shows(1_273)]).toEqual([true, true]);
  expect(row()).toBe(before);
  await event(created(5_001));
  expect(row()).toContain('ยังไม่อ่าน 61 ข้อความ, ข้อความ 5001, ');
});

it('the room opens at its latest messages again', async () => {
  await openRoom(room(1_200));
  await tapQuote();
  await act(async () => nav.push({ name: 'friend', userId: 'u2' }));
  await settle(50);
  expect(shows(1_200)).toBe(false);
  await act(async () => void window.dispatchEvent(new PopStateEvent('popstate', { state: null })));
  await settle();
  await act(async () => nav.push({ name: 'room', roomId: 'r1' }));
  await settle();
  expect([shows(1_200), shows(TO)]).toEqual([false, true]);
  expect(latest()).toBeUndefined();
  expect(list.scrollTop).toBe(end());
});

it('a reaction in Activity goes to its message, however old', async () => {
  await openRoom(room(1_200), { summaries: [summary('r1', TO), summary('r2', 5)], states: { r2: held(range(1, 5).map((s) => msg(s, {}, 'r2'))) } });
  await act(async () => nav.push({ name: 'room', roomId: 'r2' }));
  await settle();
  await act(async () => nav.push({ name: 'room', roomId: 'r1', messageId: id(300) }));
  await settle(50);
  await frames();
  expect(topOf(id(300))).toBe(MIDDLE);
  expect(ringed()).toEqual([id(300)]);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
});

it('a quote tapped before the room has caught up is gone to once it has', async () => {
  await openRoom(room(1_200), { connecting: true });
  await tapQuote();
  expect(apiMock.history).not.toHaveBeenCalled();
  await event();
  await settle(50);
  await frames();
  expect(topOf(id(1_200))).toBe(MIDDLE);
  expect(ringed()).toEqual([id(1_200)]);
});

it.each([
  ['a quote', () => tapQuote()],
  ['a pin', () => click(document.querySelector('[data-pinned-bar]')!)],
])('sending takes back a jump to %s that still waits for the room to catch up', async (_, press) => {
  await openRoom({ ...room(1_200), pins: { version: TO, items: pinsOf(TO, msg(4_960)).pins, copies: {} } }, { connecting: true });
  await press();
  await type('ช่างมัน');
  await submit();
  await event();
  await settle(50);
  await frames();
  expect(apiMock.history).not.toHaveBeenCalled();
  expect(text()).toContain('ช่างมัน');
  expect(ringed()).toEqual([]);
  expect(latest()).toBeUndefined();
  expect(list.scrollTop).toBe(end());
});

it('the focus goes along when the row that had it goes with its stretch', async () => {
  await openRoom(room(1_200));
  (quoteOf(TO) as HTMLElement).focus();
  await tapQuote();
  expect(document.activeElement?.getAttribute('data-msg-id')).toBe(id(1_200));
});

it('pictures of an old stretch are not kept on this device, nor once it has joined the latest messages', async () => {
  const db = await openAccountDb('me');
  await openRoom(room(4_900, { 4_900: picture('old'), 4_990: picture('new') }), { db });
  const load = async (name: string) => {
    await act(async () => void document.querySelector(`[data-attachment-id="${name}"] img[src$="/thumb"]`)?.dispatchEvent(new Event('load')));
    await frames();
  };
  await vi.waitFor(async () => {
    await load('new');
    expect(await getThumb(db, 'new')).not.toBeNull();
  });
  await tapQuote();
  const tile = document.querySelector('[data-attachment-id="old"] img[src$="/thumb"]');
  expect(tile).not.toBeNull();
  await load('old');
  await scrollTo(end());
  await settle(50);
  expect(latest()).toBeUndefined();
  // The same picture, still there: it does not go blank while the device is asked for it.
  expect(document.querySelector('[data-attachment-id="old"] img[src$="/thumb"]')).toBe(tile);
  await load('old');
  expect(await getThumb(db, 'old')).toBeNull();
  db.close();
});
