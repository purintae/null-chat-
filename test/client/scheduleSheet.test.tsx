import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiMock, byRole, choose, click, event, FakeWS, held, mint, msg, nav, openMenu, openRoom, receive, settle, summary, toasts } from './roomHarness';
import { ApiError } from '@/client/api';
import { noteServerTime, resetClock, serverNow } from '@/client/clock';
import { toInput } from '@/client/lib/schedule';
import type { ClientMsg, ScheduledMessage } from '@/shared/protocol';

/** The sheet that picks a time, and what becomes of the words in the field with each answer. */

// In before each start, as the harness does for the other lazy code.
await import('@/client/components/room/ScheduleSheet');

const MIN = 60_000;
const HOUR = 60 * MIN;
const clock = { now: 0 };
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

type SendFrame = Extract<ClientMsg, { t: 'send' }>;
const sends = () =>
  FakeWS.all
    .flatMap((ws) => ws.sent)
    .filter((s) => s !== 'ping')
    .map((s) => JSON.parse(s) as SendFrame)
    .filter((f) => f.t === 'send');
const field = () => document.querySelector<HTMLTextAreaElement>('#composer')!;
const sheet = () => byRole('dialog')[0];
const rows = () => [...sheet()!.querySelectorAll('li button')].map((el) => el.textContent);
const row = (name: string) => [...sheet()!.querySelectorAll('li button')].find((el) => el.textContent!.startsWith(name))!;
const own = () => sheet()!.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
const close = () => byRole('button', 'ปิด')[0] as HTMLButtonElement;

const setter = (proto: object) => Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
const type = (text: string) =>
  act(async () => {
    setter(HTMLTextAreaElement.prototype).call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
const setOwn = (value: string) =>
  act(async () => {
    setter(HTMLInputElement.prototype).call(own(), value);
    own().dispatchEvent(new Event('input', { bubbles: true }));
  });
const pressOwn = async () => {
  await click([...sheet()!.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'ตั้งเวลาส่ง')!);
  await settle(700);
};
const press = async (name: string) => {
  await click(row(name));
  await settle(700);
};
/** Opens the sheet for what is in the field. */
async function openSheet() {
  await act(async () => void byRole('button', 'ส่ง')[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await settle(300);
  await choose('ตั้งเวลาส่ง…');
  expect(sheet()).toBeDefined();
}
/** The room open, `text` typed, and the sheet over it. */
async function sheetFor(text: string, opts?: Parameters<typeof openRoom>[1]) {
  await openRoom(held([msg(1)]), opts);
  await type(text);
  await openSheet();
}
type Items = { items: ScheduledMessage[] };
/** The next schedule does not answer until it is told how. */
function hang() {
  let done!: { ok(v: Items): void; no(e: unknown): void };
  apiMock.schedule.mockReturnValueOnce(new Promise<Items>((ok, no) => (done = { ok, no })));
  return {
    ok: (v: Items = { items: [] }) => act(async () => done.ok(v)),
    no: (e: unknown) => act(async () => done.no(e)),
  };
}
const offline = () => new TypeError('offline');
const idOf = (call: number) => apiMock.schedule.mock.calls[call]![1];
const waiting = (id: string, text: string, sendAt = at(29, 20)): ScheduledMessage => ({
  id, roomId: 'r1', text, replyToId: null, sendAt, createdAt: clock.now, state: 'waiting',
});
/** The schedule and the list both lost: nobody knows. */
function loseBoth() {
  apiMock.schedule.mockRejectedValueOnce(offline());
  apiMock.scheduled.mockRejectedValueOnce(offline());
}

beforeEach(() => {
  apiMock.sentTexts.mockReset().mockResolvedValue([]);
  resetClock();
  clock.now = at(29, 11, 40);
  const now = vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  return () => now.mockRestore();
});

it('a quick time schedules at once with its reply, then empties the field', async () => {
  await openRoom(held([msg(1)]));
  await openMenu('r1-m1');
  await choose('ตอบกลับ');
  await type('ถึงบ้านแล้วบอกด้วย');
  await openSheet();
  expect(rows()).toEqual(['อีก 1 ชั่วโมงวันนี้ 12:40', 'คืนนี้วันนี้ 20:00', 'พรุ่งนี้เช้าพ. 30 ธ.ค. 08:00']);
  await press('คืนนี้');
  expect(apiMock.schedule.mock.calls).toEqual([['r1', expect.any(String), { text: 'ถึงบ้านแล้วบอกด้วย', sendAt: at(29, 20), replyToId: 'r1-m1' }]]);
  expect(field().value).toBe('');
  expect(sheet()).toBeUndefined();
  expect(document.querySelector('#composer-context')).toBeNull();
  expect(toasts()).toEqual(['ตั้งเวลาส่งวันนี้ 20:00 แล้ว']);
  expect(sends()).toEqual([]);
  expect(document.activeElement).toBe(field());
});

it('the day in the toast when it is not today', async () => {
  await sheetFor('ไว้ก่อน');
  await press('พรุ่งนี้เช้า');
  expect(toasts()).toEqual(['ตั้งเวลาส่ง พ. 30 ธ.ค. 08:00 แล้ว']);
});

it('the sheet itself has the focus when it opens, and says its title', async () => {
  await sheetFor('ไว้ก่อน');
  // Not something as tall as what it holds: UI SDK scrolls to the end of what has the focus.
  expect(document.activeElement).toBe(sheet());
  expect(document.getElementById(sheet()!.getAttribute('aria-labelledby')!)!.textContent).toBe('ตั้งเวลาส่ง');
});

it('an empty item at the end of a list is not scheduled, as it is not sent', async () => {
  await sheetFor('- นม\n- ');
  await press('คืนนี้');
  expect(apiMock.schedule.mock.calls[0]![2].text).toBe('- นม');
  expect(field().value).toBe('');
});

it('the rows follow the clock while the sheet is open', async () => {
  await sheetFor('ไว้ก่อน');
  clock.now += 10 * MIN;
  await settle(1_000);
  expect(rows()[0]).toBe('อีก 1 ชั่วโมงวันนี้ 12:50');
  clock.now = at(29, 19, 55);
  await settle(1_000);
  expect(rows()).toHaveLength(3);
  clock.now += 1_000;
  await settle(1_000);
  expect(rows()).toEqual(['อีก 1 ชั่วโมงวันนี้ 20:55', 'พรุ่งนี้เช้าพ. 30 ธ.ค. 08:00']);
  await press('อีก 1 ชั่วโมง');
  expect(apiMock.schedule.mock.calls[0]![2].sendAt).toBe(clock.now + HOUR);
});

it('an hour from now by the server, in whole milliseconds, on a device whose clock is ten minutes off', async () => {
  noteServerTime(clock.now + 10 * MIN, clock.now, clock.now + 1);
  expect(Number.isInteger(serverNow())).toBe(false);
  await sheetFor('ไว้ก่อน');
  expect(rows()[0]).toBe('อีก 1 ชั่วโมงวันนี้ 12:50');
  await press('อีก 1 ชั่วโมง');
  const { sendAt } = apiMock.schedule.mock.calls[0]![2];
  expect(Number.isInteger(sendAt)).toBe(true);
  expect(Math.abs(sendAt - (clock.now + 10 * MIN + HOUR))).toBeLessThanOrEqual(1);
});

it('coming back to the app shows the times of now at once', async () => {
  await sheetFor('ไว้ก่อน');
  // The page slept: no timer ran.
  clock.now += 3 * HOUR;
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  expect(rows()[0]).toBe('อีก 1 ชั่วโมงวันนี้ 15:40');
});

it('own time: too early or too far says so and sends nothing', async () => {
  const words = 'เลือกเวลาที่ยังไม่ถึง และไม่เกิน 1 ปี';
  const told = () => (own().getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent).join('');
  await sheetFor('ไว้ก่อน');
  expect(told()).toBe('');
  for (const bad of [toInput(at(29, 11, 40)), '2027-12-30T09:00', '']) {
    await setOwn(bad);
    expect(told()).toBe('');
    await pressOwn();
    expect(told()).toBe(words);
    expect(own().getAttribute('aria-invalid')).toBe('true');
  }
  expect(apiMock.schedule).not.toHaveBeenCalled();
  await setOwn('2026-12-30T09:30');
  expect(told()).toBe('');
  await pressOwn();
  expect(apiMock.schedule.mock.calls.map((c) => c[2])).toEqual([{ text: 'ไว้ก่อน', sendAt: at(30, 9, 30) }]);
  expect(sheet()).toBeUndefined();
  expect(field().value).toBe('');
});

it('own time starts at one that can be taken', async () => {
  await sheetFor('ไว้ก่อน');
  expect(own().value).toBe('2026-12-29T13:00');
});

it.each([
  ['400', new ApiError(400, 'invalid'), 'ตั้งเวลาไม่ได้ ลองอีกครั้ง'],
  ['403', new ApiError(403, 'closed'), 'ตั้งเวลาไม่ได้ ลองอีกครั้ง'],
  ['409 full', new ApiError(409, 'full'), 'ห้องนี้มีข้อความรอส่งครบ 20 แล้ว'],
])('refused (%s): everything stays', async (_, error, words) => {
  await sheetFor('ไว้ก่อน');
  apiMock.schedule.mockRejectedValueOnce(error);
  await press('คืนนี้');
  expect(toasts()).toEqual([words]);
  expect(field().value).toBe('ไว้ก่อน');
  expect(sheet()).toBeDefined();
  // And can be tried again.
  await press('คืนนี้');
  expect(apiMock.schedule).toHaveBeenCalledTimes(2);
  expect(field().value).toBe('');
  expect(sheet()).toBeUndefined();
  // In the place of what went wrong before.
  expect(toasts()).toEqual(['ตั้งเวลาส่งวันนี้ 20:00 แล้ว']);
});

it('unknown: says so', async () => {
  await sheetFor('ไว้ก่อน');
  loseBoth();
  await press('คืนนี้');
  expect(toasts()).toEqual(['ยังไม่รู้ว่าตั้งเวลาสำเร็จไหม ลองอีกครั้งได้']);
  expect(field().value).toBe('ไว้ก่อน');
  expect(sheet()).toBeDefined();
});

it('unknown, and then sent as usual: the question is over', async () => {
  await sheetFor('ไว้ก่อน');
  loseBoth();
  await press('คืนนี้');
  await click(close());
  await settle(700);
  expect(toasts()).toHaveLength(1);
  await click(byRole('button', 'ส่ง')[0]!);
  await settle(700);
  expect(sends()).toHaveLength(1);
  expect(toasts()).toEqual([]);
});

it('a send leaves the word that another message was scheduled', async () => {
  await sheetFor('ไว้ก่อน');
  await press('คืนนี้');
  await type('อีกข้อความ');
  await click(byRole('button', 'ส่ง')[0]!);
  await settle(700);
  expect(sends()).toHaveLength(1);
  expect(toasts()).toEqual(['ตั้งเวลาส่งวันนี้ 20:00 แล้ว']);
});

it('sent already: says so, and the words are gone from the field', async () => {
  await sheetFor('ไว้ก่อน');
  apiMock.schedule.mockRejectedValueOnce(new ApiError(409, 'sent'));
  await press('คืนนี้');
  expect(toasts()).toEqual(['ข้อความนี้ส่งไปแล้ว']);
  expect(field().value).toBe('');
  expect(sheet()).toBeUndefined();
});

it('busy: a second press does nothing, and neither ✕ nor back closes the sheet', async () => {
  await sheetFor('ไว้ก่อน');
  const answer = hang();
  await act(async () => {
    // Twice in one go, before anything is drawn again.
    for (let i = 0; i < 2; i++) row('คืนนี้').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await press('พรุ่งนี้เช้า');
  await pressOwn();
  expect(close().disabled).toBe(true);
  await act(async () => nav.back());
  await settle(700);
  expect(sheet()).toBeDefined();
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  expect(apiMock.schedule).toHaveBeenCalledTimes(1);
  await answer.ok();
  await settle(700);
  expect(sheet()).toBeUndefined();
  expect(field().value).toBe('');
});

const again = {
  'a quick row': () => row('คืนนี้'),
  'the form': () => [...sheet()!.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'ตั้งเวลาส่ง')!,
};
it.each([
  ['a quick row', 'taken'],
  ['a quick row', 'refused'],
  ['the form', 'taken'],
  ['the form', 'refused'],
] as const)('%s pressed again when the answer (%s) is in but not on screen yet: nothing more is scheduled', async (what, how) => {
  await sheetFor('ไว้ก่อน');
  let answer!: { ok(v: Items): void; no(e: unknown): void };
  apiMock.schedule.mockReturnValueOnce(new Promise<Items>((ok, no) => (answer = { ok, no })));
  const target = again[what]();
  const pressOnce = () => void target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await act(async () => pressOnce());
  await act(async () => {
    if (how === 'taken') answer.ok({ items: [] });
    else answer.no(new ApiError(400, 'invalid'));
    // At every step on the way to the screen: nothing is drawn before this ends.
    for (let i = 0; i < 30; i++) {
      pressOnce();
      await Promise.resolve();
    }
    expect(apiMock.schedule).toHaveBeenCalledTimes(1);
  });
  await settle(700);
  expect(apiMock.schedule).toHaveBeenCalledTimes(1);
  if (how === 'taken') {
    expect(sheet()).toBeUndefined();
    expect(field().value).toBe('');
    return;
  }
  expect(toasts()).toEqual(['ตั้งเวลาไม่ได้ ลองอีกครั้ง']);
  await click(again[what]());
  await settle(700);
  expect(apiMock.schedule).toHaveBeenCalledTimes(2);
  expect(sheet()).toBeUndefined();
  expect(field().value).toBe('');
});

it.each([
  ['✕', () => click(close())],
  ['back', () => act(async () => nav.back())],
])('%s closes the sheet and keeps the words and the room', async (_, leave) => {
  await sheetFor('ไว้ก่อน');
  await leave();
  await settle(700);
  expect(sheet()).toBeUndefined();
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  expect(field().value).toBe('ไว้ก่อน');
  expect(apiMock.schedule).not.toHaveBeenCalled();
  // It opens again.
  await openSheet();
});

it('a lost answer settled later empties the field and closes the sheet', async () => {
  await sheetFor('ไว้ก่อน');
  loseBoth();
  await press('คืนนี้');
  apiMock.scheduled.mockResolvedValue({ items: [waiting(idOf(0), 'ไว้ก่อน')] });
  await receive({ t: 'scheduled.changed', roomId: 'r1' });
  await settle(700);
  expect(field().value).toBe('');
  expect(sheet()).toBeUndefined();
  // The bar and the room tell it: nobody is waiting for an answer by now.
  expect(toasts()).toEqual([]);
  // Dealt with once: the same words typed again are new ones.
  await type('ไว้ก่อน');
  await settle(100);
  expect(field().value).toBe('ไว้ก่อน');
});

it('settled later, and the field holds something else by now: it stays', async () => {
  await sheetFor('ไว้ก่อน');
  loseBoth();
  await press('คืนนี้');
  await click(close());
  await settle(700);
  await type('ไว้ก่อนนะ');
  apiMock.scheduled.mockResolvedValue({ items: [waiting(idOf(0), 'ไว้ก่อน')] });
  await receive({ t: 'scheduled.changed', roomId: 'r1' });
  await settle(100);
  expect(field().value).toBe('ไว้ก่อนนะ');
  // Acknowledged: coming to hold those words later empties nothing.
  await type('ไว้ก่อน');
  await settle(100);
  expect(field().value).toBe('ไว้ก่อน');
});

it('settled later while another message is edited: the edit goes on, and the draft under it is gone', async () => {
  await openRoom(held([msg(1), msg(2, { senderId: 'me', text: 'ของเดิม' })]));
  await type('ไว้ก่อน');
  await openSheet();
  loseBoth();
  await press('คืนนี้');
  await click(close());
  await settle(700);
  await openMenu('r1-m2');
  await choose('แก้ไข');
  await type('ของใหม่');
  apiMock.scheduled.mockResolvedValue({ items: [waiting(idOf(0), 'ไว้ก่อน')] });
  await receive({ t: 'scheduled.changed', roomId: 'r1' });
  await settle(100);
  expect(field().value).toBe('ของใหม่');
  await click(byRole('button', 'ยกเลิกการแก้ไข')[0]!);
  expect(field().value).toBe('');
});

it('no answer, but the room has it: that counts as scheduled, whatever the list says', async () => {
  await sheetFor('ไว้ก่อน');
  const answer = hang();
  await press('คืนนี้');
  await event({ cursor: 2, kind: 'message.created', message: msg(2, { id: idOf(0), senderId: 'me', text: 'ไว้ก่อน' }) });
  await answer.no(offline());
  await settle(700);
  expect(toasts()).toEqual([]);
  expect(field().value).toBe('');
  expect(sheet()).toBeUndefined();
});

it('no answer and no list of its own, but one that came meanwhile has it: no toast either', async () => {
  await sheetFor('ไว้ก่อน');
  const answer = hang();
  await press('คืนนี้');
  apiMock.scheduled.mockResolvedValueOnce({ items: [waiting(idOf(0), 'ไว้ก่อน')] });
  await receive({ t: 'scheduled.changed', roomId: 'r1' });
  await settle(100);
  expect(field().value).toBe('ไว้ก่อน');
  apiMock.scheduled.mockRejectedValueOnce(offline());
  await answer.no(offline());
  await settle(700);
  expect(toasts()).toEqual([]);
  expect(field().value).toBe('');
  expect(sheet()).toBeUndefined();
});

it('emptying the field gives up the id of a schedule nobody knows about; leaving it as it is does not', async () => {
  await sheetFor('ไว้ก่อน');
  loseBoth();
  await press('คืนนี้');
  loseBoth();
  await press('คืนนี้');
  expect(idOf(1)).toBe(idOf(0));
  await click(close());
  await settle(700);
  await type('');
  await type('ไว้ก่อน');
  await openSheet();
  await press('คืนนี้');
  expect(idOf(2)).not.toBe(idOf(0));
});

// ---- rooms ----

const twoRooms = {
  width: 1060,
  summaries: [summary('r1', 1), summary('r2', 1, { peer: { ...mint, userId: 'u3', profileName: 'Bo', roomId: 'r2' } })],
  states: { r2: held([msg(1, {}, 'r2')]) },
};
const goTo = async (roomId: string) => {
  await act(async () => nav.push({ name: 'room', roomId }));
  await settle(700);
  expect(nav.route).toEqual({ name: 'room', roomId });
};

it.each([
  ['taken', (a: ReturnType<typeof hang>) => a.ok(), ''],
  ['sent already', (a: ReturnType<typeof hang>) => a.no(new ApiError(409, 'sent')), ''],
  ['refused', (a: ReturnType<typeof hang>) => a.no(new ApiError(400, 'invalid')), 'ของห้องแรก'],
])('another room is opened before the answer (%s): it hears nothing of it', async (_, answerWith, left) => {
  await sheetFor('ของห้องแรก', twoRooms);
  const answer = hang();
  await press('คืนนี้');
  await goTo('r2');
  expect(sheet()).toBeUndefined();
  await type('ของห้องแรก');
  await answerWith(answer);
  await settle(700);
  expect(field().value).toBe('ของห้องแรก');
  expect(sheet()).toBeUndefined();
  expect(toasts()).toEqual([]);
  await goTo('r1');
  expect(field().value).toBe(left);
  await goTo('r2');
  expect(field().value).toBe('ของห้องแรก');
});

it('left in the very moment the answer comes: the draft is gone all the same', async () => {
  await sheetFor('ของห้องแรก', twoRooms);
  let answer!: (v: Items) => void;
  apiMock.schedule.mockReturnValueOnce(new Promise<Items>((ok) => (answer = ok)));
  await press('คืนนี้');
  await act(async () => {
    answer({ items: [] });
    // Past the answer's own steps, before anything is drawn for it.
    for (let i = 0; i < 20; i++) await Promise.resolve();
    nav.push({ name: 'room', roomId: 'r2' });
  });
  await settle(700);
  // The answer was drawn in the first room before the second one was.
  expect(toasts()).toEqual(['ตั้งเวลาส่งวันนี้ 20:00 แล้ว']);
  await goTo('r1');
  expect(field().value).toBe('');
});

it('back in the room before the answer: the field is emptied there, unless it holds something else by then', async () => {
  await sheetFor('ของห้องแรก', twoRooms);
  const first = hang();
  await press('คืนนี้');
  await goTo('r2');
  await goTo('r1');
  expect(field().value).toBe('ของห้องแรก');
  await first.ok();
  await settle(100);
  expect(field().value).toBe('');

  await type('อีกข้อความ');
  await openSheet();
  const second = hang();
  await press('คืนนี้');
  await goTo('r2');
  await goTo('r1');
  await type('อีกข้อความหนึ่ง');
  await second.ok();
  await settle(100);
  expect(field().value).toBe('อีกข้อความหนึ่ง');
});

it('settled while another room is open: the draft is empty on coming back', async () => {
  await sheetFor('ของห้องแรก', twoRooms);
  loseBoth();
  await press('คืนนี้');
  await goTo('r2');
  await type('ของห้องแรก');
  apiMock.scheduled.mockResolvedValue({ items: [waiting(idOf(0), 'ของห้องแรก')] });
  await receive({ t: 'scheduled.changed', roomId: 'r1' });
  await settle(700);
  expect(field().value).toBe('ของห้องแรก');
  await goTo('r1');
  expect(field().value).toBe('');
});
