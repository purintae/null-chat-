import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Message, RoomEvent } from '@/shared/protocol';
import { apiMock, byRole, choose, click, connect, contentHeight, drop, event, FakeWS, frames, held, list, msg, openMenu, openRoom, range, receive, ROW, scroller, settle, toasts, topOf, VIEW } from './roomHarness';
import { ApiError, type HistoryQuery } from '@/client/api';

/** Quotes of messages that are not among the loaded ones: 4,941 to 5,000, of a room that begins with 1. */
const [FROM, TO] = [4_941, 5_000];
const id = (seq: number) => `r1-m${seq}`;
const seqOf = (messageId: string) => Number(messageId.slice('r1-m'.length));

/** What the server's room holds that is not plain words of Mint's. */
let special: Record<number, Partial<Message>> = {};
const at = (seq: number) => msg(seq, special[seq]);
const history = async (_: string, q: HistoryQuery): Promise<Message[]> => {
  if (q.aroundId !== undefined) return range(Math.max(1, seqOf(q.aroundId) - 25), Math.min(TO, seqOf(q.aroundId) + 24)).map(at);
  if (q.from !== undefined) return range(q.from, Math.min(TO, q.from + 49)).map(at);
  const before = q.before ?? TO + 1;
  return range(Math.max(1, before - 50), before - 1).map(at);
};
const lookup = async (_: string, ids: string[]) => ids.map((one) => at(seqOf(one)));
/** From now on `lookup` answers only when it is told to, each request in turn; what it says is what the server had when it was asked. */
function hang() {
  const waiting: { ok(m: Message[]): void; fail(e: Error): void; had: Message[] }[] = [];
  apiMock.lookup.mockImplementation((_, ids) => new Promise((ok, fail) => waiting.push({ ok, fail, had: ids.map((one) => at(seqOf(one))) })));
  return {
    release: () =>
      act(async () => {
        const { ok, had } = waiting.shift()!;
        ok(had);
      }),
    refuse: () => act(async () => waiting.shift()!.fail(new ApiError(503, 'unavailable'))),
  };
}
/** The originals asked for so far, request by request. */
const asked = () => apiMock.lookup.mock.calls.map(([, ids]) => ids.map(seqOf).sort((a, b) => a - b));

beforeEach(() => {
  special = {};
  apiMock.history.mockImplementation(history);
  apiMock.lookup.mockImplementation(lookup);
});

/** The latest messages, all read, with what is special about them. */
const room = (over: Record<number, Partial<Message>>) => {
  Object.assign(special, over);
  return held(range(FROM, TO).map(at));
};
const to = (seq: number, over: Partial<Message> = {}): Partial<Message> => ({ replyToId: id(seq), ...over });
const picture: Partial<Message> = {
  type: 'attachment', attachmentIds: ['pic'],
  attachments: [{ id: 'pic', kind: 'image', mime: 'image/jpeg', size: 1, name: null, width: 10, height: 10, durationMs: null, placeholder: null, hasThumb: true }],
};
/** The quote in a message: whose, and what it says. */
const quoteIn = (row: Element | null | undefined) => {
  const name = row?.querySelector('button span.font-bold');
  return name ? [name.textContent, name.nextElementSibling!.textContent] : null;
};
const quote = (seq: number) => quoteIn(document.querySelector(`[data-msg-id="${id(seq)}"]`));
const UNKNOWN = ['', 'ข้อความต้นทาง'];
const shows = (seq: number) => document.getElementById(`msg-${id(seq)}`) !== null;
const field = () => document.querySelector<HTMLTextAreaElement>('#composer')!;
/** What the bar over the composer says; null: it is not there. */
const bar = () => {
  const el = document.querySelector('#composer-context');
  return el && [...el.children].map((line) => line.textContent!.trim());
};
const latest = () => byRole('button', /^ไปข้อความล่าสุด/)[0];
const end = () => contentHeight() - VIEW;
const scrollTo = (top: number) =>
  act(async () => {
    scroller()!.scrollTop = top;
    scroller()!.dispatchEvent(new Event('scroll'));
  });
const tapQuote = async (seq: number) => {
  await click(document.querySelector(`[data-msg-id="${id(seq)}"] button`)!);
  await frames();
};
const reconnect = async () => {
  await connect();
  await receive({ t: 'events', roomId: 'r1', events: [] });
  await settle();
};
const created = (seq: number, over: Partial<Message> = {}): RoomEvent => ({ cursor: seq, kind: 'message.created', message: msg(seq, over) });
const sends = () => FakeWS.all.flatMap((ws) => ws.sent).filter((s) => s !== 'ping').map((s) => JSON.parse(s) as { t: string; id: string; text: string; replyToId?: string }).filter((f) => f.t === 'send');
const send = async (words: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), words);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => void field().closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  return sends().at(-1)!;
};
const byMenu = async (seq: number) => {
  await openMenu(id(seq));
  await choose('ตอบกลับ');
};
const bySwipe = async (seq: number) => {
  const bubble = document.querySelector(`[data-msg-id="${id(seq)}"]`)!;
  for (const [type, x] of [['pointerdown', 100], ['pointermove', 140], ['pointermove', 200], ['pointerup', 200]] as const) {
    await act(async () => void bubble.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'touch', clientX: x, clientY: 0 })));
  }
};
const platforms = [['Safari', false], ['Chrome, which anchors the list itself', true]] as const;

it('a quote whose original is not loaded gets its name and words, for both sides', async () => {
  const mine = { senderId: 'me' };
  await openRoom(room({ 1_300: mine, 4_960: to(4_950), 4_990: to(1_200, mine), 4_998: to(1_300), 4_999: to(1_300, mine), [TO]: to(1_200), 4_910: to(700), 4_911: to(1_200), 1_210: to(300) }));
  expect([4_990, TO, 4_998, 4_999, 4_960].map(quote)).toEqual([
    ['Mint', 'ข้อความ 1200'], ['Mint', 'ข้อความ 1200'], ['คุณ', 'ข้อความ 1300'], ['คุณ', 'ข้อความ 1300'], ['Mint', 'ข้อความ 4950'],
  ]);
  expect(asked()).toEqual([[1_200, 1_300]]);

  // Once a page, for what it lacks.
  await scrollTo(0);
  await settle(50);
  expect([quote(4_910), quote(4_911)]).toEqual([['Mint', 'ข้อความ 700'], ['Mint', 'ข้อความ 1200']]);
  expect(asked().slice(1)).toEqual([[700]]);

  // In an older stretch as well.
  await tapQuote(TO);
  expect(quote(1_210)).toEqual(['Mint', 'ข้อความ 300']);
  expect(asked().slice(2)).toEqual([[300]]);
  // An original is not a message of the list.
  await click(latest()!);
  expect([shows(300), shows(1_200)]).toEqual([false, false]);
});

it('until then, and when it fails or offline: ข้อความต้นทาง, no toast; asked again on reconnect', async () => {
  const load = hang();
  await openRoom(room({ [TO]: to(1_200) }), { offline: true });
  expect(quote(TO)).toEqual(UNKNOWN);
  expect(asked()).toEqual([]);
  await reconnect();
  expect(asked()).toEqual([[1_200]]);
  expect(quote(TO)).toEqual(UNKNOWN);

  await load.refuse();
  await settle(5_000);
  expect(quote(TO)).toEqual(UNKNOWN);
  expect(toasts()).toEqual([]);
  expect(asked()).toHaveLength(1);

  await drop();
  await settle();
  expect(asked()).toHaveLength(1);
  await reconnect();
  expect(asked()).toEqual([[1_200], [1_200]]);
  await load.release();
  expect(quote(TO)).toEqual(['Mint', 'ข้อความ 1200']);
});

it('a request that fails only after the connection came back is made once more', async () => {
  const load = hang();
  await openRoom(room({ [TO]: to(1_200) }));
  await drop();
  await settle();
  await reconnect();
  expect(asked()).toHaveLength(1);
  await load.refuse();
  expect(asked()).toHaveLength(2);
  await load.refuse();
  await settle(5_000);
  expect(asked()).toHaveLength(2);
  // A new reply asks for its original, and again for the one that failed.
  await event(created(5_001, to(900)));
  expect(asked().slice(2)).toEqual([[900, 1_200]]);
  await load.release();
  expect([quote(TO), quote(5_001)]).toEqual([['Mint', 'ข้อความ 1200'], ['Mint', 'ข้อความ 900']]);
});

it('an edit shows, an unsend shows ยกเลิกข้อความแล้ว, a late answer brings nothing back', async () => {
  const load = hang();
  await openRoom(room({ 4_998: to(1_300), 4_999: to(1_200), [TO]: to(1_100) }));
  // The answer has left the server, and these overtake it.
  await event({ cursor: 5_001, kind: 'message.deleted', id: id(1_100), deletedAt: 9 });
  await event({ cursor: 5_002, kind: 'message.edited', id: id(1_200), text: 'แก้ก่อนคำตอบ', entities: [], editedAt: 9 });
  await load.release();
  expect([quote(TO), quote(4_999), quote(4_998)]).toEqual([['Mint', 'ยกเลิกข้อความแล้ว'], ['Mint', 'แก้ก่อนคำตอบ'], ['Mint', 'ข้อความ 1300']]);
  await event({ cursor: 5_003, kind: 'message.edited', id: id(1_300), text: 'แก้ทีหลัง', entities: [], editedAt: 9 });
  expect(quote(4_998)).toEqual(['Mint', 'แก้ทีหลัง']);
  await event({ cursor: 5_004, kind: 'message.deleted', id: id(1_300), deletedAt: 9 });
  expect(quote(4_998)).toEqual(['Mint', 'ยกเลิกข้อความแล้ว']);
  expect(asked()).toHaveLength(1);
});

it.each([
  ['the menu, then the end', byMenu, () => click(latest()!)],
  ['a swipe, then the end', bySwipe, () => click(latest()!)],
  ['the menu, then another quote', byMenu, () => tapQuote(1_200)],
])('replying from far back keeps the bar and the quote after going to the end (%s)', async (_, reply, leave) => {
  await openRoom(room({ 1_200: to(300), [TO]: to(1_200) }));
  await tapQuote(TO);
  await settle(50);
  // Nothing more is told: what the reply needs is on this device.
  apiMock.lookup.mockReset().mockImplementation(() => new Promise(() => {}));
  await reply(1_201);
  expect(bar()).toEqual(['ตอบกลับ Mint', 'ข้อความ 1201']);
  await leave();
  await settle(50);
  expect(shows(1_201)).toBe(false);
  expect(bar()).toEqual(['ตอบกลับ Mint', 'ข้อความ 1201']);

  const sent = await send('ตามนี้');
  expect(sent).toMatchObject({ text: 'ตามนี้', replyToId: id(1_201) });
  expect(quoteIn(document.querySelector(`[data-msg-id="${sent.id}"]`))).toEqual(['Mint', 'ข้อความ 1201']);
  expect(bar()).toBeNull();
  expect(list.scrollTop).toBe(end());
  expect(asked().flat()).not.toContain(1_201);
  // The next one is no reply.
  await receive({ t: 'ack', id: sent.id, seq: 5_001, createdAt: 1 });
  const next = await send('อีกข้อความ');
  expect([next.text, next.replyToId]).toEqual(['อีกข้อความ', undefined]);
});

it('while a reply is set its bar shows, its words known or not; they come without taking the focus', async () => {
  await openRoom(room({ [TO]: to(1_200) }));
  await tapQuote(TO);
  await byMenu(1_201);
  await click(latest()!);
  field().blur();
  // The room is loaded again: nothing of before is left on this device.
  const load = hang();
  await receive({ t: 'reset', roomId: 'r1' });
  expect(bar()).toEqual(['ตอบกลับ', 'ข้อความต้นทาง']);
  await settle(50);
  expect(shows(TO)).toBe(true);
  expect(bar()).toEqual(['ตอบกลับ', 'ข้อความต้นทาง']);
  expect(asked().at(-1)).toEqual([1_200, 1_201]);
  await load.release();
  expect(bar()).toEqual(['ตอบกลับ Mint', 'ข้อความ 1201']);
  expect(document.activeElement).toBe(document.body);
  expect(await send('ถึงแล้ว')).toMatchObject({ replyToId: id(1_201) });
});

it('a reply ends when its original turns out to be unsent', async () => {
  await openRoom(room({ [TO]: to(1_200) }));
  await tapQuote(TO);
  await byMenu(1_201);
  await click(latest()!);
  special[1_201] = { text: null, deletedAt: 9 };
  await receive({ t: 'reset', roomId: 'r1' });
  await settle(50);
  expect(bar()).toBeNull();
  expect((await send('ไม่ตอบแล้ว')).replyToId).toBeUndefined();
});

/** Every other message is a reply to one that is not loaded, and a quote takes a line more once it has its name. */
const growing = (over: Record<number, Partial<Message>> = {}) => {
  list.heightOf = (row) => (quoteIn(row)?.[0] ? ROW + 30 : ROW);
  const state = room({ ...Object.fromEntries(range(FROM, TO).filter((seq) => seq % 2 === 0).map((seq) => [seq, to(seq - 4_000)])), ...over });
  return state;
};

it.each(platforms)('the row being read does not move when quotes above it grow (%s)', async (_, anchoring) => {
  list.anchoring = anchoring;
  const load = hang();
  await openRoom(growing({ [TO - 1]: to(1_200), 1_190: to(300), 1_192: to(301), 1_200: to(302) }));
  // The first row is cut off by the edge, and is one that grows.
  await scrollTo(29 * ROW + 20);
  expect(topOf(id(4_970))).toBe(-20);
  await load.release();
  expect(quote(4_970)).toEqual(['Mint', 'ข้อความ 970']);
  expect(topOf(id(4_971))).toBe(ROW - 20);

  // The same in an older stretch.
  await tapQuote(TO - 1);
  await scrollTo(list.scrollTop + 10);
  const top = topOf(id(1_195));
  await load.release();
  expect(quote(1_190)).toEqual(['Mint', 'ข้อความ 300']);
  expect(topOf(id(1_195))).toBe(top);
});

/** How often the room itself has given the list a place, from now on. */
function moves() {
  const set = vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTop')!.set!);
  const from = set.mock.calls.length;
  return () => set.mock.calls.length - from;
}

it('a page and the originals its quotes lack join in one step: the list moves once', async () => {
  const load = hang();
  // The last of these is of a message that comes with it.
  await openRoom(growing({ 4_910: to(700), 4_911: to(1_200), 4_912: to(4_905) }));
  await load.release();
  await scrollTo(20);
  const top = topOf(id(4_945));
  const moved = moves();
  // The page is here, and what it quotes is not.
  expect([shows(4_910), asked().at(-1)]).toEqual([false, [700, 1_200]]);
  await load.release();
  expect([quote(4_910), quote(4_911)]).toEqual([['Mint', 'ข้อความ 700'], ['Mint', 'ข้อความ 1200']]);
  expect(topOf(id(4_945))).toBe(top);
  expect(moved()).toBe(1);
  // None of them is asked for again.
  await settle();
  expect(asked()).toHaveLength(2);
});

it('so do a page after an older stretch and its originals, and nothing moves at all', async () => {
  const load = hang();
  await openRoom(growing({ [TO - 1]: to(1_200), 1_230: to(300) }));
  await load.release();
  await tapQuote(TO - 1);
  await scrollTo(end() - 100);
  const moved = moves();
  expect([shows(1_230), asked().at(-1)]).toEqual([false, [300]]);
  await load.release();
  expect(quote(1_230)).toEqual(['Mint', 'ข้อความ 300']);
  expect(moved()).toBe(0);
});

it('a page does not wait long for its originals, nor for ones that do not come', async () => {
  const load = hang();
  await openRoom(growing({ 4_910: to(700), 4_860: to(800) }));
  await load.release();
  await scrollTo(20);
  await settle(300);
  expect(shows(4_910)).toBe(false);
  await settle(200);
  expect(quote(4_910)).toEqual(UNKNOWN);
  // They come by themselves then, over the row that is being read.
  const top = topOf(id(4_945));
  await load.release();
  expect(quote(4_910)).toEqual(['Mint', 'ข้อความ 700']);
  expect(topOf(id(4_945))).toBe(top);
  expect(asked()).toHaveLength(2);

  await scrollTo(30);
  expect(shows(4_860)).toBe(false);
  await load.refuse();
  expect(quote(4_860)).toEqual(UNKNOWN);
  expect(toasts()).toEqual([]);
});

it('originals that a page asked for are asked for once more when the connection came back before they failed', async () => {
  const load = hang();
  await openRoom(room({ 4_910: to(700) }));
  await scrollTo(20);
  await settle(500);
  expect([quote(4_910), asked()]).toEqual([UNKNOWN, [[700]]]);
  await drop();
  await settle();
  await reconnect();
  expect(asked()).toHaveLength(1);
  await load.refuse();
  expect(asked()).toEqual([[700], [700]]);
  await load.release();
  expect(quote(4_910)).toEqual(['Mint', 'ข้อความ 700']);
});

it('originals that a page asked for in vain are not asked for again as it joins, but on the next connection', async () => {
  const load = hang();
  await openRoom(room({ 4_910: to(700) }));
  await scrollTo(20);
  await load.refuse();
  expect([shows(4_910), quote(4_910)]).toEqual([true, UNKNOWN]);
  await settle(5_000);
  expect(asked()).toEqual([[700]]);
  await drop();
  await settle();
  await reconnect();
  expect(asked()).toEqual([[700], [700]]);
  await load.release();
  expect(quote(4_910)).toEqual(['Mint', 'ข้อความ 700']);
  expect(asked()).toHaveLength(2);
});

it('so too when the connection was gone by then, and when a new reply lacks its original as well', async () => {
  const load = hang();
  await openRoom(room({ 4_910: to(700), 4_860: to(800) }));
  await scrollTo(20);
  await drop();
  await load.refuse();
  expect([shows(4_910), asked()]).toEqual([true, [[700]]]);
  await settle();
  await reconnect();
  expect(asked().slice(1)).toEqual([[700]]);
  await load.release();

  await scrollTo(30);
  await load.refuse();
  expect([shows(4_860), asked().slice(2)]).toEqual([true, [[800]]]);
  await event(created(5_001, to(900)));
  expect(asked().slice(3)).toEqual([[800, 900]]);
});

it('a list the browser has kept in place itself is left alone', async () => {
  list.anchoring = true;
  const load = hang();
  await openRoom(growing());
  // The browser goes by the row that the edge cuts off: here one that does not grow.
  await scrollTo(30 * ROW + 20);
  const top = topOf(id(4_972));
  const moved = moves();
  await load.release();
  expect(quote(4_970)).toEqual(['Mint', 'ข้อความ 970']);
  expect([topOf(id(4_972)), moved()]).toEqual([top, 0]);
});

it.each(platforms)('a reader at the end of the room stays at it when quotes grow (%s)', async (_, anchoring) => {
  list.anchoring = anchoring;
  const load = hang();
  await openRoom(growing());
  const before = end();
  expect(list.scrollTop).toBe(before);
  await load.release();
  expect(end()).toBe(before + 30 * 30);
  expect(list.scrollTop).toBe(end());
  // And goes on following the room.
  await event(created(5_001));
  expect(list.scrollTop).toBe(end());
});

it.each([
  ['higher up', 29 * ROW, false],
  ['at the end', null, false],
  ['at the end, with a new message meanwhile', null, true],
])('quotes that grow under a picture: the reader comes back to where they were (%s)', async (_, scrolled, news) => {
  const load = hang();
  await openRoom(growing({ 4_971: picture, 4_995: { ...picture, attachmentIds: ['pic2'], attachments: [{ ...picture.attachments![0]!, id: 'pic2' }] } }));
  if (scrolled !== null) await scrollTo(scrolled);
  const first = id(scrolled === null ? TO - 11 : 4_970);
  const top = topOf(first);
  await click(document.querySelector(`[data-attachment-id="${scrolled === null ? 'pic2' : 'pic'}"]`)!);
  await settle(50);
  const viewer = () => document.querySelector('[aria-label="ดูรูปและวิดีโอ"]');
  expect(viewer()).not.toBeNull();
  if (news) await event(created(5_001));
  await load.release();
  await click(viewer()!.querySelector('[aria-label="ปิด"]')!);
  await settle(700);
  expect(viewer()).toBeNull();
  expect(quote(4_970)).toEqual(['Mint', 'ข้อความ 970']);
  // At the end it is the end that stays, unless there is something new below it.
  if (scrolled === null && !news) expect(list.scrollTop).toBe(end());
  else expect(topOf(first)).toBe(top);
});

const edited = (cursor: number, seq: number, words: string): RoomEvent => ({ cursor, kind: 'message.edited', id: id(seq), text: words, entities: [], editedAt: cursor });
const unsent = (cursor: number, seq: number): RoomEvent => ({ cursor, kind: 'message.deleted', id: id(seq), deletedAt: 9 });
/** A row is a line taller for each "ยาว" it shows, in its own words or in its quote. */
const byWords = (row: HTMLElement) => ROW + 18 * (row.textContent!.split('ยาว').length - 1);
const viewer = () => document.querySelector('[aria-label="ดูรูปและวิดีโอ"]');
const openPicture = async () => {
  await click(document.querySelector('[data-attachment-id="pic"]')!);
  await settle(50);
  expect(viewer()).not.toBeNull();
};
const closePicture = async () => {
  await click(viewer()!.querySelector('[aria-label="ปิด"]')!);
  await settle(700);
  expect(viewer()).toBeNull();
};

const above = [['of a message that is not loaded', 1_200, 1], ['of a loaded one, and the message itself', 4_945, 2]] as const;
it.each(above.flatMap(([what, original, rows]) => platforms.flatMap(([platform, anchoring]) => [false, true].map((covered) => ({ what, original, rows, platform, anchoring, covered })))))(
  'an edit and an unsend above do not move the row being read: a quote $what ($platform, under a picture: $covered)',
  async ({ original, rows, anchoring, covered }) => {
    list.anchoring = anchoring;
    list.heightOf = byWords;
    await openRoom(room({ 4_950: to(original), 4_971: picture }));
    await scrollTo(29 * ROW + 20);
    const top = topOf(id(4_971));
    const height = contentHeight();
    if (covered) await openPicture();
    await event(edited(5_001, original, 'ยาว'));
    expect(quote(4_950)).toEqual(['Mint', 'ยาว']);
    expect(contentHeight()).toBe(height + rows * 18);
    expect(topOf(id(4_971))).toBe(top);
    if (covered) {
      await closePicture();
      expect(topOf(id(4_971))).toBe(top);
      await openPicture();
    }
    await event(unsent(5_002, original));
    expect(quote(4_950)).toEqual(['Mint', 'ยกเลิกข้อความแล้ว']);
    expect(contentHeight()).toBe(height);
    if (covered) await closePicture();
    expect(topOf(id(4_971))).toBe(top);
  },
);

it('nor do they in an older stretch', async () => {
  list.heightOf = byWords;
  await openRoom(room({ [TO]: to(1_200), 1_190: to(300) }));
  await tapQuote(TO);
  const top = topOf(id(1_200));
  await event(edited(5_001, 300, 'ยาว'));
  await event(edited(5_002, 1_185, 'ยาว ยาว'));
  expect(quote(1_190)).toEqual(['Mint', 'ยาว']);
  expect(contentHeight()).toBe(50 * ROW + 3 * 18);
  expect(topOf(id(1_200))).toBe(top);
  await event(unsent(5_003, 300), unsent(5_004, 1_185));
  expect(contentHeight()).toBe(50 * ROW);
  expect(topOf(id(1_200))).toBe(top);
});

it.each(platforms)('a reader a little above the end is not moved when nothing changes its height (%s)', async (_, anchoring) => {
  list.anchoring = anchoring;
  const load = hang();
  await openRoom(room({ 4_950: to(1_200), 4_951: to(1_201), 4_991: picture }));
  const place = end() - 100;
  await scrollTo(place);
  await load.release();
  expect(quote(4_950)).toEqual(['Mint', 'ข้อความ 1200']);
  expect(list.scrollTop).toBe(place);
  await event(edited(5_001, 1_200, 'แก้แล้ว'));
  await event(edited(5_002, 4_980, 'แก้แล้ว'));
  expect(list.scrollTop).toBe(place);

  await openPicture();
  await event(unsent(5_003, 1_200));
  await event(edited(5_004, 4_980, 'แก้อีก'));
  await closePicture();
  expect(quote(4_950)).toEqual(['Mint', 'ยกเลิกข้อความแล้ว']);
  expect(list.scrollTop).toBe(place);
  // Near enough to go on following the room, as before.
  await scrollTo(place + 1);
  await event(created(5_005));
  expect(list.scrollTop).toBe(end());
});

// The layout effect alone: in a browser the list's own ResizeObserver, which the harness does not run by itself, then
// takes a reader this near the end to it, as with anything that grows there.
it.each(platforms)('a reader a little above the end keeps the row being read when an answer grows the quotes above it (%s)', async (_, anchoring) => {
  list.anchoring = anchoring;
  const load = hang();
  await openRoom(growing());
  await scrollTo(end() - 100);
  const top = topOf(id(4_987));
  await load.release();
  expect(topOf(id(4_987))).toBe(top);
});

it.each(platforms.flatMap(([platform, anchoring]) => [false, true].map((covered) => ({ platform, anchoring, covered }))))(
  'a reader at the very end stays at it through an edit and an unsend ($platform, under a picture: $covered)',
  async ({ anchoring, covered }) => {
    list.anchoring = anchoring;
    list.heightOf = byWords;
    await openRoom(room({ 4_950: to(1_200), 4_991: picture, [TO]: to(1_200) }));
    const before = end();
    expect(list.scrollTop).toBe(before);
    if (covered) await openPicture();
    await event(edited(5_001, 1_200, 'ยาว ยาว'));
    if (covered) await closePicture();
    expect(end()).toBe(before + 4 * 18);
    expect(list.scrollTop).toBe(end());
    if (covered) await openPicture();
    await event(unsent(5_002, 1_200));
    if (covered) await closePicture();
    expect(end()).toBe(before);
    expect(list.scrollTop).toBe(before);
  },
);

it('what changes nothing on the list measures nothing: typing, presence, receipts and the ring', async () => {
  await openRoom(room({ [TO]: to(1_200), [TO - 1]: to(4_950) }));
  await tapQuote(TO - 1);
  // The place is taken by measuring the list, which begins with its padding.
  const styles = vi.spyOn(window, 'getComputedStyle');
  const measured = () => styles.mock.calls.filter(([el]) => el === scroller()).length;
  await settle(2_000); // the ring goes
  await receive({ t: 'typing', roomId: 'r1', userId: 'u2' });
  await receive({ t: 'online', userId: 'u2', online: true });
  await event({ cursor: 5_001, kind: 'member.read', userId: 'u2', seq: TO });
  await event({ cursor: 5_002, kind: 'member.delivered', userId: 'u2', seq: TO });
  await settle(10_000);
  expect(measured()).toBe(0);
  await event(edited(5_003, 1_200, 'แก้แล้ว'));
  expect(measured()).toBe(1);
  // Nor with a change that waits for its message.
  await event({ cursor: 5_004, kind: 'member.read', userId: 'me', seq: TO });
  expect(measured()).toBe(1);
  styles.mockRestore();
});

it('an original the room does not have is asked for once', async () => {
  apiMock.lookup.mockResolvedValue([]);
  await openRoom(room({ [TO]: to(1_200) }));
  expect(asked()).toEqual([[1_200]]);
  expect(quote(TO)).toEqual(UNKNOWN);
  await event(created(5_001, to(1_200)));
  await drop();
  await settle();
  await reconnect();
  await settle(5_000);
  expect(asked()).toHaveLength(1);
  expect(quote(5_001)).toEqual(UNKNOWN);
  expect(toasts()).toEqual([]);
});
