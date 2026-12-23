import { act } from 'react';
import { expect, it } from 'vitest';
import type { RoomPins } from '@/shared/protocol';
import { apiMock, byRole, choose, click, connect, drop, event, held, msg, openMenu, openRoom, pinsOf, range, ref, settle, summary, text, toasts } from './roomHarness';
import { ApiError } from '@/client/api';
import { canPin } from '@/client/lib/messageActions';
import type { LocalMessage } from '@/client/store';

const messages = () => range(1, 8).map((s) => msg(s, s % 2 ? {} : { senderId: 'me' }));
const three = (by = 'u2') => pinsOf(8, [msg(1), by], msg(2, { senderId: 'me' }), msg(3));
const alert = () => document.querySelector<HTMLElement>('[role="alertdialog"]');

it('the menu offers ปักหมุด after คัดลอก, and เอาหมุดออก on a pinned message', async () => {
  await openRoom(held(messages(), pinsOf(8, msg(1))));
  const names = (await openMenu('r1-m8')).slice(-6);
  expect(names).toEqual(['ตอบกลับ', 'ส่งต่อ', 'คัดลอก', 'ปักหมุด', 'แก้ไข', 'ยกเลิกส่ง']);
  apiMock.pin.mockResolvedValue(pinsOf(9, msg(1), [msg(8, { senderId: 'me' }), 'me']));
  await choose('ปักหมุด');
  expect(apiMock.pin.mock.calls).toEqual([['r1', 'r1-m8', undefined]]);
  expect((await openMenu('r1-m8')).slice(-3)).toEqual(['เอาหมุดออก', 'แก้ไข', 'ยกเลิกส่ง']);
  await choose('คัดลอก');
  // Mint's message, pinned by Mint: mine to take away all the same.
  apiMock.unpin.mockResolvedValue(pinsOf(10, [msg(8, { senderId: 'me' }), 'me']));
  expect((await openMenu('r1-m1')).slice(-4)).toEqual(['ตอบกลับ', 'ส่งต่อ', 'คัดลอก', 'เอาหมุดออก']);
  await choose('เอาหมุดออก');
  expect(apiMock.unpin.mock.calls).toEqual([['r1', 'r1-m1']]);
  expect(alert()).toBeNull();
  expect(await openMenu('r1-m1')).toContain('ปักหมุด');
});

it('no pin item before the pins are known, as with a server that has none: nothing is said about it', async () => {
  apiMock.pins.mockRejectedValue(new ApiError(404, 'not_found'));
  await openRoom(held(messages()));
  expect(await openMenu('r1-m1')).not.toContain('ปักหมุด');
  await choose('คัดลอก');
  expect(apiMock.pins).toHaveBeenCalledTimes(1);
  expect(toasts()).not.toContainEqual(expect.stringContaining('หมุด'));
});

it('no pin item offline or in a closed room', async () => {
  await openRoom(held(messages(), three()));
  expect(await openMenu('r1-m1')).toContain('เอาหมุดออก');
  await choose('คัดลอก');
  await drop();
  for (const id of ['r1-m1', 'r1-m5']) {
    const names = await openMenu(id);
    expect(names).toContain('คัดลอก');
    expect(names.filter((n) => n.includes('หมุด'))).toEqual([]);
    await choose('คัดลอก');
  }
});

it('a closed room offers neither', async () => {
  await openRoom(held(messages(), three()), { summaries: [summary('r1', 8, { canSend: false })] });
  for (const id of ['r1-m1', 'r1-m5']) {
    const names = await openMenu(id);
    expect(names).toContain('คัดลอก');
    expect(names.filter((n) => n.includes('หมุด'))).toEqual([]);
    await choose('คัดลอก');
  }
});

it.each([
  ['u2', 'แทนหมุดเก่าสุด “ข้อความ 1” ที่ Mint ปักไว้ไหม ข้อความนี้ยังอยู่ในแชท แต่หมุดจะหายจากทั้งสองเครื่อง'],
  ['me', 'แทนหมุดเก่าสุด “ข้อความ 1” ที่คุณปักไว้ไหม ข้อความนี้ยังอยู่ในแชท แต่หมุดจะหายจากทั้งสองเครื่อง'],
])('a fourth pin asks, naming the pin held longest (pinned by %s)', async (by, body) => {
  await openRoom(held(messages(), three(by)));
  await openMenu('r1-m5');
  await choose('ปักหมุด');
  expect(alert()!.textContent).toContain('ปักครบ 3 ข้อความแล้ว');
  expect(alert()!.textContent).toContain(body);
  expect(document.activeElement?.textContent).toBe('ยกเลิก');
  await click(byRole('button', 'ยกเลิก')[0]!);
  await settle(700);
  expect(apiMock.pin).not.toHaveBeenCalled();

  await openMenu('r1-m5');
  await choose('ปักหมุด');
  apiMock.pin.mockResolvedValue(pinsOf(9, msg(2), msg(3), msg(5)));
  await click(byRole('button', 'แทนหมุดนี้')[0]!);
  await settle(700);
  expect(apiMock.pin.mock.calls).toEqual([['r1', 'r1-m5', 'r1-m1']]);
  expect(alert()).toBeNull();
  expect(await openMenu('r1-m1')).toContain('ปักหมุด');
});

it('a 409 asks again with the pins it brought', async () => {
  await openRoom(held(messages(), three()));
  await openMenu('r1-m5');
  await choose('ปักหมุด');
  // Mint replaced m1 with m4 a moment ago; the news has not reached this device.
  apiMock.pin.mockRejectedValueOnce(new ApiError(409, 'full', { error: 'full', pins: pinsOf(9, msg(2), msg(3), msg(4)) }));
  await click(byRole('button', 'แทนหมุดนี้')[0]!);
  await settle(700);
  expect(alert()!.textContent).toContain('แทนหมุดเก่าสุด “ข้อความ 2”');
  apiMock.pin.mockResolvedValue(pinsOf(10, msg(3), msg(4), msg(5)));
  await click(byRole('button', 'แทนหมุดนี้')[0]!);
  await settle(700);
  expect(apiMock.pin.mock.calls).toEqual([['r1', 'r1-m5', 'r1-m1'], ['r1', 'r1-m5', 'r1-m2']]);
  expect(toasts()).toEqual([]);
});

it('a room this device thinks has space, but is full, asks too', async () => {
  await openRoom(held(messages(), pinsOf(8, msg(1), msg(2))));
  await openMenu('r1-m5');
  apiMock.pin.mockRejectedValueOnce(new ApiError(409, 'full', { error: 'full', pins: three() }));
  await choose('ปักหมุด');
  await settle(700);
  expect(alert()!.textContent).toContain('แทนหมุดเก่าสุด “ข้อความ 1”');
});

it.each([['the message to pin', 5], ['the pin to replace', 1]])('the question closes when %s is unsent', async (_, seq) => {
  await openRoom(held(messages(), three()));
  await openMenu('r1-m5');
  await choose('ปักหมุด');
  expect(alert()).not.toBeNull();
  await event({ cursor: 9, kind: 'message.deleted', id: `r1-m${seq}`, deletedAt: 1 });
  await settle(700);
  expect(alert()).toBeNull();
  expect(apiMock.pin).not.toHaveBeenCalled();
});

it('replacing after the connection dropped says it failed', async () => {
  await openRoom(held(messages(), three()));
  await openMenu('r1-m5');
  await choose('ปักหมุด');
  await drop();
  await click(byRole('button', 'แทนหมุดนี้')[0]!);
  await settle(700);
  expect(apiMock.pin).not.toHaveBeenCalled();
  expect(toasts()).toEqual(['ปักหมุดไม่สำเร็จ']);
});

it('refused: says so once, and asks for the rooms again when it is not allowed', async () => {
  await openRoom(held(messages(), three()));
  apiMock.unpin.mockRejectedValue(new ApiError(403, 'not_allowed'));
  apiMock.rooms.mockClear();
  // Mint blocked me: only the next list says the room is closed, and never why.
  apiMock.rooms.mockResolvedValue([summary('r1', 8, { canSend: false })]);
  await openMenu('r1-m1');
  await choose('เอาหมุดออก');
  expect(toasts()).toEqual(['เอาหมุดออกไม่สำเร็จ']);
  expect(apiMock.rooms).toHaveBeenCalledTimes(1);
  expect(apiMock.unpin).toHaveBeenCalledTimes(1);
  expect(text()).toContain('ยังไม่ได้เป็นเพื่อนกัน');
  expect(text()).not.toContain('บล็อก');
});

it('no answer: what the server really has decides, and nothing is sent twice', async () => {
  await openRoom(held(messages(), pinsOf(8, msg(1))));
  // Saved, but the answer was lost.
  apiMock.pin.mockRejectedValue(new DOMException('timeout', 'TimeoutError'));
  apiMock.pins.mockResolvedValueOnce(pinsOf(9, msg(1), msg(5)));
  await openMenu('r1-m5');
  await choose('ปักหมุด');
  expect(toasts()).toEqual([]);
  expect(await openMenu('r1-m5')).toContain('เอาหมุดออก');
  await choose('คัดลอก');
  await settle(10_000);
  // Not saved.
  apiMock.pins.mockResolvedValueOnce(pinsOf(9, msg(1), msg(5)));
  await openMenu('r1-m6');
  await choose('ปักหมุด');
  expect(toasts()).toEqual(['ปักหมุดไม่สำเร็จ']);
  await settle(10_000);
  // Nobody knows.
  apiMock.pins.mockRejectedValueOnce(new TypeError('network'));
  await openMenu('r1-m7');
  await choose('ปักหมุด');
  expect(toasts()).toEqual(['ตรวจสอบหมุดไม่ได้ รอเชื่อมต่ออีกครั้ง']);
  expect(apiMock.pin).toHaveBeenCalledTimes(3);
});

it('pins that failed to load are asked for again when the socket opens, not before', async () => {
  apiMock.pins.mockRejectedValueOnce(new TypeError('network'));
  await openRoom(held(messages()));
  await settle(5_000);
  expect(apiMock.pins).toHaveBeenCalledTimes(1);
  apiMock.pins.mockResolvedValue(pinsOf(8, msg(1)));
  await drop();
  await settle(5_000);
  await connect();
  await settle();
  expect(apiMock.pins).toHaveBeenCalledTimes(2);
  expect(await openMenu('r1-m1')).toContain('เอาหมุดออก');
});

it('a pin whose content is not on this device is asked for once', async () => {
  await openRoom(held(range(100, 108).map((s) => msg(s)), pinsOf(100, msg(101))));
  expect(apiMock.pins).not.toHaveBeenCalled();
  apiMock.pins.mockResolvedValue(pinsOf(109, msg(101), msg(2)));
  await event({ cursor: 109, kind: 'room.pins', pins: [ref(101), ref(2)], actor: 'u2' });
  await settle();
  expect(apiMock.pins).toHaveBeenCalledTimes(1);
});

it('any stored message may be pinned, whoever sent it and whatever it holds', () => {
  const m = held([msg(1)]).messages.get('r1-m1')!;
  expect(canPin(m)).toBe(true);
  expect(canPin({ ...m, flags: 4, text: null, type: 'attachment' })).toBe(true);
  for (const over of [{ status: 'sending' }, { status: 'failed' }, { status: 'checking' }, { deletedAt: 1 }, { type: 'system' }] as Partial<LocalMessage>[]) {
    expect(canPin({ ...m, ...over })).toBe(false);
  }
});

it('a long link in the question wraps inside it', async () => {
  const link = 'https://example.com/' + 'a'.repeat(200);
  const list = messages();
  list[0] = msg(1, { text: link });
  await openRoom(held(list, pinsOf(8, list[0]!, msg(2), msg(3))));
  await openMenu('r1-m5');
  await choose('ปักหมุด');
  const words = [...alert()!.querySelectorAll('span')].find((el) => el.textContent!.startsWith('แทนหมุดเก่าสุด “https'))!;
  expect(words.className).toContain('[overflow-wrap:anywhere]');
});

it('a pin that changes while the pins are being fetched is asked for afterwards', async () => {
  const answers: ((p: RoomPins) => void)[] = [];
  apiMock.pins.mockImplementation(() => new Promise((ok) => answers.push(ok)));
  await openRoom(held(range(100, 108).map((s) => msg(s))));
  expect(answers).toHaveLength(1);
  await event({ cursor: 109, kind: 'room.pins', pins: [ref(2)], actor: 'u2' });
  // The answer on its way is from before that.
  await act(async () => answers[0]!(pinsOf(0)));
  await settle(50);
  expect(answers).toHaveLength(2);
  await act(async () => answers[1]!(pinsOf(109, msg(2))));
  expect(document.querySelector('[data-pinned-bar]')!.textContent).toBe('Mint ปักไว้ข้อความ 2');
});
