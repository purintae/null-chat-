import { act } from 'react';
import { expect, it, vi } from 'vitest';
import type { Message, RoomPins } from '@/shared/protocol';
import { ApiError } from '@/client/api';
import { apiMock, byRole, choose, click, drop, event, frames, held, list, msg, nav, openMenu, openRoom, pinsOf, range, reads, ref, resizeHeader, scroller, settle, summary, text, toasts, topOf } from './roomHarness';

const [FROM, TO] = [4_941, 5_000];
const OLD = 'สรุป: ดูที่ https://example.com/plan ก่อนนะ';
const photo = { id: 'pic', kind: 'image' as const, mime: 'image/jpeg', size: 1, name: null, width: 10, height: 10, durationMs: null, placeholder: null, hasThumb: true };
/** Far older than what this device holds. */
const old = msg(1, { text: OLD });
const withPhoto = msg(1, { text: OLD, type: 'attachment', attachments: [photo], attachmentIds: ['pic'] });
/** Pinned in this order: a loaded message, then the old one, so the bar opens on the old one. */
const room = (m: Message = old) => held(range(FROM, TO).map((s) => msg(s)), pinsOf(TO, msg(4_990), m));

/** What the server answers: the page before a message, or the one around the old pin. */
const pages = async (_: string, q: { before?: number; aroundId?: string }) =>
  q.aroundId === old.id ? [old, ...range(2, 25).map((s) => msg(s))] : range(Math.max(1, q.before! - 50), q.before! - 1).map((s) => msg(s));
/** History that does not answer until it is told to. */
function hang() {
  const waiting: (() => void)[] = [];
  apiMock.history.mockImplementation((r, q) => new Promise((ok) => waiting.push(() => ok(pages(r, q)))));
  return () => act(async () => waiting.splice(0).forEach((go) => go()));
}
const bar = () => document.querySelector<HTMLButtonElement>('[data-pinned-bar]')!;
const sheet = () => document.querySelector<HTMLElement>('[data-pinned-sheet]');
const tap = () => click(bar());
const close = async () => {
  await click(byRole('button', 'ปิด')[0]!);
  await settle(700);
};
/** Opens the sheet the quick way: history never answers. */
async function openSheet(m?: Message, opts?: Parameters<typeof openRoom>[1]) {
  const release = hang();
  await openRoom(room(m), opts);
  await tap();
  await settle(3_000);
  expect(sheet()).not.toBeNull();
  return release;
}
const scrollTo = (top: number) =>
  act(async () => {
    scroller()!.scrollTop = top;
    scroller()!.dispatchEvent(new Event('scroll'));
  });

it('an old pin is gone to, however old', async () => {
  apiMock.history.mockImplementation(pages);
  await openRoom(room());
  expect(bar().textContent).toContain('2 จาก 2');
  await tap();
  await frames();
  expect(apiMock.history.mock.calls).toEqual([['r1', { aroundId: 'r1-m1', limit: 50 }, expect.any(AbortSignal)]]);
  expect(sheet()).toBeNull();
  expect(document.querySelector('[data-msg-id="r1-m1"]')!.className).toContain('ring-ink');
  expect(bar().textContent).toContain('1 จาก 2');
  // The other one is among the latest messages: they show again.
  await tap();
  await frames();
  expect(document.querySelector('[data-msg-id="r1-m4990"]')!.className).toContain('ring-ink');
  expect(document.getElementById('msg-r1-m1')).toBeNull();
  expect(apiMock.history).toHaveBeenCalledTimes(1);
});

it('a pin that is not in the room any more: no sheet, and it says so', async () => {
  apiMock.history.mockRejectedValue(new ApiError(404, 'not_found'));
  await openRoom(room());
  await tap();
  await settle(50);
  expect(sheet()).toBeNull();
  expect(toasts()).toEqual(['ไม่พบข้อความต้นทาง']);
});

it.each([
  ['the page fails', false, () => void apiMock.history.mockRejectedValue(new ApiError(503, 'unavailable'))],
  ['it takes more than 3 s', false, () => void hang()],
  ['the socket is down', true, () => {}],
])('a pin whose words are not on this device either, and %s: no sheet, and it is not said to be gone', async (_, offline, answers) => {
  apiMock.pins.mockRejectedValue(new ApiError(503, 'unavailable'));
  answers();
  await openRoom({ ...room(), pins: { version: TO, items: [ref(1)], copies: {} } }, { offline });
  await tap();
  await settle(3_000);
  expect(sheet()).toBeNull();
  expect(toasts()).toEqual(['ไปที่ข้อความนี้ไม่สำเร็จ ลองอีกครั้ง']);
  expect(bar().getAttribute('aria-busy')).toBeNull();
});

it('more than 3 s: the sheet opens with the whole message', async () => {
  await openSheet();
  const s = sheet()!;
  expect(s.textContent).toContain(OLD);
  expect(s.textContent).toContain('ยังเลื่อนไปหาข้อความนี้ในแชทไม่ได้');
  expect(s.textContent).toContain('Mint');
  expect(s.textContent).toMatch(/13 ธ\.ค\. 2569 09:00/);
  expect(s.querySelector('a')!.getAttribute('href')).toBe('https://example.com/plan');
  expect(byRole('button').map((b) => b.textContent!.trim() || b.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['คัดลอก', 'เอาหมุดออก', 'ปิด']));
});

it('slower than 3 s: the sheet opens, and the page that comes after that changes nothing', async () => {
  const release = hang();
  await openRoom(room());
  await tap();
  expect(bar().getAttribute('aria-busy')).toBe('true');
  await settle(2_900);
  expect(sheet()).toBeNull();
  await settle(100);
  expect(sheet()!.textContent).toContain('ยังเลื่อนไปหาข้อความนี้ในแชทไม่ได้');
  await release();
  await settle();
  expect(apiMock.history).toHaveBeenCalledTimes(1);
  expect(document.getElementById('msg-r1-m1')).toBeNull();
  expect(document.getElementById('msg-r1-m5000')).not.toBeNull();
});

it('a page that fails: the sheet opens at once', async () => {
  apiMock.history.mockRejectedValue(new TypeError('network'));
  await openRoom(room());
  await tap();
  await settle(50);
  expect(sheet()!.textContent).toContain('ยังเลื่อนไปหาข้อความนี้ในแชทไม่ได้');
  expect(toasts()).toEqual([]);
});

it('offline and not on the device: the sheet opens at once, to read and to copy', async () => {
  await openRoom(room(), { offline: true });
  await tap();
  await settle(50);
  expect(sheet()!.textContent).toContain('ออฟไลน์อยู่ จึงเลื่อนไปหาในแชทไม่ได้');
  expect(byRole('button', 'เอาหมุดออก')).toEqual([]);
  expect(byRole('button', 'คัดลอก')).toHaveLength(1);
  expect(apiMock.history).not.toHaveBeenCalled();
  // The other pin is on the device: it is gone to as ever.
  await close();
  await tap();
  await frames();
  expect(sheet()).toBeNull();
  expect(bar().textContent).toContain('2 จาก 2');
});

it.each([['Safari', false], ['Chrome, which anchors the list itself', true]])('a trip that fails, its sheet and closing that do not move the reader (%s)', async (_, anchoring) => {
  list.anchoring = anchoring;
  apiMock.history.mockRejectedValue(new TypeError('network'));
  await openRoom(room());
  await scrollTo(1_000);
  const at = topOf('r1-m4965');
  await tap();
  await settle(100);
  expect(sheet()).not.toBeNull();
  expect(topOf('r1-m4965')).toBe(at);
  await close();
  expect(topOf('r1-m4965')).toBe(at);
});

it.each([['Safari', false], ['Chrome, which anchors the list itself', true]])('a page that lands behind the sheet does not move the reader (%s)', async (_, anchoring) => {
  list.anchoring = anchoring;
  const release = hang();
  await openRoom(room());
  await scrollTo(0); // asks for the page before
  await scrollTo(1_000);
  const at = topOf('r1-m4965');
  await tap();
  await settle(3_000);
  await release();
  await settle();
  expect(document.getElementById('msg-r1-m4891')).not.toBeNull();
  expect(topOf('r1-m4965')).toBe(at);
  await close();
  expect(topOf('r1-m4965')).toBe(at);
});

it('messages arriving behind the sheet are not read', async () => {
  await openSheet();
  await event({ cursor: 5_001, kind: 'message.created', message: msg(5_001) });
  await settle(2_000);
  expect(reads()).toEqual([]);
  await close();
  // With room under the last row, as the composer has it: the row clears the composer.
  list.under = 150;
  await act(async () => {
    list.scrollTop = 2_600;
    scroller()!.dispatchEvent(new Event('scroll'));
  });
  await settle(2_000);
  expect(reads()).toEqual([5_001]);
});

it('closing goes to the next pin', async () => {
  await openSheet();
  expect(bar().textContent).toContain('2 จาก 2');
  await close();
  expect(sheet()).toBeNull();
  expect(bar().textContent).toContain('1 จาก 2');
});

it('เอาหมุดออก waits for the server, then closes at the newest pin left', async () => {
  await openSheet();
  let answer!: (p: RoomPins) => void;
  apiMock.unpin.mockReturnValue(new Promise((ok) => (answer = ok)));
  await click(byRole('button', 'เอาหมุดออก')[0]!);
  await settle(700);
  expect(apiMock.unpin.mock.calls).toEqual([['r1', 'r1-m1']]);
  expect(sheet()).not.toBeNull();
  await act(async () => answer(pinsOf(5_001, msg(4_990))));
  await settle(700);
  expect(sheet()).toBeNull();
  expect(bar().textContent).toBe('Mint ปักไว้ข้อความ 4990');
});

it('the friend taking the pin away closes it at the newest pin left', async () => {
  await openSheet();
  await event({ cursor: 5_001, kind: 'room.pins', pins: [ref(4_990)], actor: 'u2' });
  await settle(700);
  expect(sheet()).toBeNull();
  expect(bar().textContent).toBe('Mint ปักไว้ข้อความ 4990');
});

it('an unsend closes the sheet and the picture over it, at once and with every word', async () => {
  await openSheet(withPhoto);
  await click(byRole('button', 'เปิดรูป')[0]!);
  await settle(50);
  expect(document.querySelector('[aria-label="ดูรูปและวิดีโอ"]')).not.toBeNull();
  await event({ cursor: 5_001, kind: 'message.deleted', id: 'r1-m1', deletedAt: 9 });
  expect(sheet()).toBeNull();
  expect(document.querySelector('[aria-label="ดูรูปและวิดีโอ"]')).toBeNull();
  expect(text()).not.toContain('ดูที่');
  // With no pin left the bar goes too: focus lands on the room's name, not nowhere.
  await event({ cursor: 5_002, kind: 'room.pins', pins: [], actor: 'u2' });
  await settle(700);
  expect(document.activeElement).not.toBe(document.body);
});

it('a picture opens over the sheet; Escape and Back close only the picture', async () => {
  await openSheet(withPhoto);
  const viewer = () => document.querySelector<HTMLElement>('[aria-label="ดูรูปและวิดีโอ"]');
  const show = async () => {
    await click(byRole('button', 'เปิดรูป')[0]!);
    await settle(50);
    expect(viewer()).not.toBeNull();
  };
  await show();
  await act(async () => void (document.activeElement ?? viewer()!).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  await settle(700);
  expect(viewer()).toBeNull();
  expect(sheet()).not.toBeNull();
  await show();
  const back = () => act(async () => void window.dispatchEvent(new PopStateEvent('popstate', { state: null })));
  await back();
  await settle(700);
  expect(viewer()).toBeNull();
  expect(sheet()).not.toBeNull();
  await back();
  await settle(700);
  expect(sheet()).toBeNull();
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
});

it('leaving the room on the way opens no sheet', async () => {
  const release = hang();
  await openRoom(room(), { summaries: [summary('r1', TO), summary('r2', 5)], states: { r2: held(range(1, 5).map((s) => msg(s, {}, 'r2'))) } });
  await tap();
  await act(async () => nav.push({ name: 'room', roomId: 'r2' }));
  await settle(1_000);
  await release();
  await settle(5_000);
  expect(sheet()).toBeNull();
  expect(toasts()).toEqual([]);
  expect(apiMock.history).toHaveBeenCalledTimes(1);
});

it('losing the connection with the sheet open takes away what can not be done', async () => {
  await openSheet();
  expect(byRole('button', 'เอาหมุดออก')).toHaveLength(1);
  await drop();
  expect(byRole('button', 'เอาหมุดออก')).toEqual([]);
  expect(sheet()).not.toBeNull();
});

it("a deleted account's files stay gone in the sheet", async () => {
  const gone = summary('r1', TO, { canSend: false, peer: { userId: 'u2', username: '', profileName: '', avatarId: null, online: false, roomId: 'r1' } });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
  await openSheet(withPhoto, { summaries: [gone] });
  const s = sheet()!;
  expect(s.textContent).toContain('ไฟล์นี้ถูกลบแล้ว');
  expect(s.textContent).toContain('บัญชีที่ถูกลบ');
  expect(s.querySelectorAll('img')).toHaveLength(0);
  expect(s.querySelectorAll('a[href*="/api/files/"]')).toHaveLength(0);
  expect(byRole('button', 'เอาหมุดออก')).toEqual([]);
});

it('while it looks, the bar shows it; once it is there, or for a message that is loaded, it does not', async () => {
  const release = hang();
  await openRoom(room());
  const spinner = () => bar().querySelector('[data-busy]');
  expect(spinner()).toBeNull();
  await tap();
  expect(spinner()).not.toBeNull();
  await settle(3_000);
  expect(spinner()).toBeNull();
  await close();
  // The other pin is loaded.
  await tap();
  expect(spinner()).toBeNull();
  await frames();
  await release();
});

it('a tap before the room has caught up is shown and kept, not dropped', async () => {
  const state = held(range(FROM, TO).map((s) => msg(s)), pinsOf(TO, msg(4_990)));
  await openRoom(state, { connecting: true });
  await tap();
  expect(bar().querySelector('[data-busy]')).not.toBeNull();
  await event();
  await frames();
  await settle(50);
  await frames();
  expect(bar().querySelector('[data-busy]')).toBeNull();
  expect(document.querySelector('[data-msg-id="r1-m4990"]')!.className).toContain('ring-ink');
});

it.each([
  ['a picture', async () => void (await click(byRole('button', 'เปิดรูป')[0]!))],
  ['the forward dialog', async () => (await openMenu('r1-m4999'), await choose('ส่งต่อ'))],
  ['a message menu', async () => void (await openMenu('r1-m4999'))],
])('opening %s on the way gives up looking: no sheet over it, nor after it', async (_, open) => {
  hang();
  const list = range(FROM, TO).map((s) => msg(s, s === TO ? { type: 'attachment', attachments: [photo], attachmentIds: ['pic'] } : {}));
  await openRoom(held(list, pinsOf(TO, msg(4_990), old)));
  await tap();
  await open();
  await settle(5_000);
  expect(sheet()).toBeNull();
  expect(bar().querySelector('[data-busy]')).toBeNull();
  // The visit did not happen: the bar still offers it.
  expect(bar().textContent).toContain('2 จาก 2');
});

it.each([['at the end of the chat', 2_400], ['further up', 1_000]])('a header that grows behind the sheet does not move a reader %s', async (_, top) => {
  hang();
  await openRoom(room());
  await scrollTo(top);
  const at = topOf('r1-m4985');
  await tap();
  await settle(3_000);
  // The connection notice, or another bar.
  await resizeHeader(64);
  await close();
  expect(topOf('r1-m4985')).toBe(at);
  await resizeHeader(-64);
  expect(topOf('r1-m4985')).toBe(at);
});

it('an older page that lands after a visit leaves the reader at the pin', async () => {
  const release = hang();
  await openRoom(held(range(FROM, TO).map((s) => msg(s)), pinsOf(TO, msg(4_990))));
  await scrollTo(0); // asks for the page before
  expect(apiMock.history).toHaveBeenCalledTimes(1);
  await tap();
  await frames();
  const at = topOf('r1-m4990');
  await release();
  await settle(50);
  expect(document.getElementById('msg-r1-m4891')).not.toBeNull();
  expect(topOf('r1-m4990')).toBe(at);
});
