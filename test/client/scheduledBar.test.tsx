import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMock, byRole, choose, click, contentHeight, event, FakeWS, frames, held, list, ME, mint, msg, nav, openMenu, openRoom, range, reads, receive, resized, scroller, settle, summary, toasts, topOf, VIEW } from './roomHarness';
import { ApiError } from '@/client/api';
import { resetClock } from '@/client/clock';
import { parsePath } from '@/client/nav/routes';
import type { ClientMsg, Message, ScheduledMessage } from '@/shared/protocol';

/** The messages that wait for their time: the bar over the composer, their list, and editing one. */

// In before each start, as the harness does for the other lazy code.
await import('@/client/components/room/ScheduleSheet');
await import('@/client/components/room/ScheduledSheet');

const clock = { now: 0 };
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const waiting = (id: string, text: string, sendAt: number, over: Partial<ScheduledMessage> = {}): ScheduledMessage => ({
  id, roomId: 'r1', text, replyToId: null, sendAt, createdAt: sendAt - 1_000, state: 'waiting', ...over,
});
const HOME = waiting('s-home', 'ถึงบ้านแล้วบอกด้วย', at(29, 20));
const PAPERS = waiting('s-papers', 'อย่าลืมเอกสารนะ', at(30, 8));
const LATE = waiting('s-late', 'ตื่นยัง', at(29, 9), { state: 'failed' });

/** What the server has: the rows of r1 that wait, and the messages that went out. */
const server = { waiting: [] as ScheduledMessage[], sent: [] as Message[] };
const answer = () => ({ items: server.waiting });
const take = (id: string) => {
  if (!server.waiting.some((m) => m.id === id)) throw new ApiError(404, 'not_found');
  server.waiting = server.waiting.filter((m) => m.id !== id);
};

const field = () => document.querySelector<HTMLTextAreaElement>('#composer')!;
const context = () => document.querySelector('#composer-context')?.textContent ?? null;
const bar = () => document.querySelector<HTMLButtonElement>('[data-scheduled-bar]');
const sheet = () => document.querySelector<HTMLElement>('[data-scheduled-sheet]');
const inSheet = () => sheet()!.closest('[role="dialog"]')!.contains(document.activeElement);
const rows = () => [...(sheet()?.querySelectorAll<HTMLButtonElement>('li button') ?? [])];
const rowOf = (m: ScheduledMessage) => rows().find((el) => el.textContent!.includes(m.text))!;
const items = () => byRole('menuitem').map((el) => el.textContent!.trim());
const item = (name: string) => byRole('menuitem').find((el) => el.textContent!.trim() === name)!;
const timeField = () => document.querySelector<HTMLInputElement>('input[type="datetime-local"]');
const question = () => byRole('alertdialog')[0];
const save = () => byRole('button', 'บันทึก')[0]!;
const back = () => act(async () => void window.dispatchEvent(new PopStateEvent('popstate', { state: null })));

type Frame = Extract<ClientMsg, { t: 'send' | 'edit' }>;
const changesSent = () =>
  FakeWS.all
    .flatMap((ws) => ws.sent)
    .filter((s) => s !== 'ping')
    .map((s) => JSON.parse(s) as Frame)
    .filter((f) => f.t === 'send' || f.t === 'edit');

const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
const type = (text: string) =>
  act(async () => {
    setValue.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });

/** The room open, with `list` waiting. */
async function openWith(list: ScheduledMessage[], opts?: Parameters<typeof openRoom>[1]) {
  server.waiting = list;
  await openRoom(held([msg(1), msg(2, { senderId: 'me', text: 'ของเดิม' })]), opts);
}
async function openList() {
  await click(bar()!);
  await settle(700);
  expect(sheet()).not.toBeNull();
}
async function menuOf(m: ScheduledMessage): Promise<string[]> {
  await click(rowOf(m));
  await settle(300);
  return items();
}
async function command(m: ScheduledMessage, name: string) {
  await menuOf(m);
  await choose(name);
}
/** Chooses to cancel `m` and answers the question. */
async function cancel(m: ScheduledMessage, reply = 'ยกเลิกข้อความ') {
  await command(m, 'ยกเลิกข้อความนี้');
  await click(byRole('button', reply)[0]!);
  await settle(700);
}
/** Begins to edit `m` from the list. */
async function edit(m: ScheduledMessage) {
  await openList();
  await command(m, 'แก้ข้อความ');
  await settle(700);
  expect(sheet()).toBeNull();
}
const pressSave = async () => {
  await click(save());
  await settle(100);
};
/** The list changed on the server, by another device or by itself. */
const changed = async (list: ScheduledMessage[]) => {
  server.waiting = list;
  await receive({ t: 'scheduled.changed', roomId: 'r1' });
  await settle(700);
};
let cursor = 2;
/** The message goes out: the room gets it. The list still has it, as it can be a moment behind. */
async function goesOut(m: ScheduledMessage) {
  const message = msg(++cursor, { id: m.id, senderId: 'me', text: m.text });
  server.sent.push(message);
  await event({ cursor, kind: 'message.created', message });
  await settle(700);
}

type Call = 'reschedule' | 'cancelScheduled' | 'sendScheduled';
/** The next call of `name` does not answer until it is told how. */
function hang(name: Call) {
  let done!: { ok(): void; no(e: unknown): void };
  (apiMock[name] as { mockImplementationOnce(fn: () => Promise<unknown>): void }).mockImplementationOnce(
    () => new Promise((ok, no) => (done = { ok: () => ok(answer()), no })),
  );
  return {
    raw: () => done,
    ok: () => act(async () => done.ok()),
    no: (e: unknown) => act(async () => done.no(e)),
  };
}
const offline = () => new TypeError('offline');

beforeEach(() => {
  server.waiting = [];
  server.sent = [];
  cursor = 2;
  apiMock.scheduled.mockImplementation(async () => answer());
  apiMock.sentTexts.mockReset().mockImplementation(async (_, ids) => server.sent.filter((m) => ids.includes(m.id)));
  apiMock.cancelScheduled.mockImplementation(async (_, id) => (take(id), answer()));
  apiMock.sendScheduled.mockImplementation(async (_, id) => (take(id), answer()));
  apiMock.reschedule.mockImplementation(async (_, id, change) => {
    if (!server.waiting.some((m) => m.id === id)) throw new ApiError(404, 'not_found');
    server.waiting = server.waiting.map((m) => (m.id === id ? { ...m, ...change } : m));
    return answer();
  });
  resetClock();
  clock.now = at(29, 11, 40);
  vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  return () => void vi.restoreAllMocks();
});

// ---- the bar ----

it('no bar without waiting messages; one line with them', async () => {
  await openWith([]);
  expect(bar()).toBeNull();
  await changed([HOME, PAPERS]);
  expect(bar()!.tagName).toBe('BUTTON');
  expect(bar()!.textContent).toBe('รอส่ง 2 ข้อความ · ถัดไปวันนี้ 20:00');
  // Over everything of the composer.
  expect(bar()!.compareDocumentPosition(document.querySelector('form')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await changed([]);
  expect(bar()).toBeNull();
});

it('the bar turns to danger when one can not be sent', async () => {
  await openWith([HOME, LATE]);
  expect(bar()!.textContent).toBe('ส่งไม่ได้ 1 ข้อความ');
  expect(bar()!.className).toContain('text-danger');
  await changed([HOME]);
  expect(bar()!.className).not.toContain('text-danger');
});

it('the time in the bar is that of now, on the next day too', async () => {
  await openWith([PAPERS]);
  expect(bar()!.textContent).toBe('รอส่ง 1 ข้อความ · ถัดไปพ. 30 ธ.ค. 08:00');
  clock.now = at(30, 0, 1);
  await settle(60_000);
  expect(bar()!.textContent).toBe('รอส่ง 1 ข้อความ · ถัดไปวันนี้ 08:00');
});

it('a short screen hides the bar while the field has the focus', async () => {
  const tall = window.innerHeight;
  const resize = (px: number) =>
    act(async () => {
      Object.defineProperty(window, 'innerHeight', { value: px, configurable: true });
      window.dispatchEvent(new Event('resize'));
    });
  await openWith([HOME]);
  await act(async () => field().focus());
  expect(bar()).not.toBeNull();
  await resize(500);
  expect(bar()).toBeNull();
  await act(async () => field().blur());
  expect(bar()).not.toBeNull();
  await act(async () => field().focus());
  expect(bar()).toBeNull();
  await resize(tall);
  expect(bar()).not.toBeNull();
});

it.each([
  ['at the end of the chat', 2_400],
  ['further up', 1_000],
])('the list of messages does not move when the bar comes or goes (%s)', async (_, top) => {
  await openRoom(held(range(1, 60).map((s) => msg(s))));
  await act(async () => {
    scroller()!.scrollTop = top;
    scroller()!.dispatchEvent(new Event('scroll'));
  });
  const place = topOf('r1-m30');
  /** The composer's bar, and the room it takes under the last row, have grown by `px`. */
  const grown = async (px: number) => {
    const el = [...scroller()!.parentElement!.children].find((c) => (c as HTMLElement).style.bottom === 'var(--kb, 0px)')!;
    Object.defineProperty(el, 'offsetHeight', { configurable: true, value: 64 + px });
    list.under = px;
    await resized(el);
  };
  const atEnd = () => list.scrollTop === contentHeight() - VIEW;
  const was = atEnd();
  await changed([HOME]);
  await grown(52);
  // Who reads the end stays there: the last message is not under the bar.
  if (was) expect(atEnd()).toBe(true);
  else expect(topOf('r1-m30')).toBe(place);
  await changed([]);
  await grown(0);
  expect(topOf('r1-m30')).toBe(place);
});

// ---- the list ----

it('the list: failed first, then by time; three lines at most; a reply has its icon', async () => {
  await openWith([PAPERS, { ...HOME, replyToId: 'r1-m1' }, LATE]);
  await openList();
  expect(byRole('dialog').map((d) => d.textContent)).toEqual([expect.stringContaining('รอส่ง')]);
  expect(rows().map((el) => el.textContent)).toEqual([
    'ส่งไม่ได้ · ตั้งไว้วันนี้ 09:00ตื่นยัง',
    'วันนี้ 20:00ถึงบ้านแล้วบอกด้วย',
    'พ. 30 ธ.ค. 08:00อย่าลืมเอกสารนะ',
  ]);
  for (const el of rows()) expect(el.querySelector('.line-clamp-3')).not.toBeNull();
  expect(rows().map((el) => el.querySelector('[aria-label="ตอบกลับ"]') !== null)).toEqual([false, true, false]);
  expect(rowOf(LATE).querySelector('.text-danger')).not.toBeNull();
  expect(rowOf(HOME).querySelector('.text-danger')).toBeNull();
  // The sheet itself has the focus and says its title: UI SDK scrolls to the end of what has it, and the list is long.
  const { activeElement } = document;
  expect(activeElement!.getAttribute('role')).toBe('dialog');
  expect(document.getElementById(activeElement!.getAttribute('aria-labelledby')!)!.textContent).toBe('รอส่ง');
});

it('trying and checking say so', async () => {
  clock.now = at(29, 9, 30);
  await openWith([{ ...LATE, state: 'unsure' }, HOME]);
  await openList();
  expect(rows()[0]!.textContent).toBe('กำลังลองส่ง · ตั้งไว้วันนี้ 09:00ตื่นยัง');
  clock.now = at(29, 10, 1);
  await settle(60_000);
  expect(rows()[0]!.textContent).toBe('กำลังตรวจสอบ · ตั้งไว้วันนี้ 09:00ตื่นยัง');
});

it('send now', async () => {
  await openWith([HOME, PAPERS]);
  await openList();
  expect(await menuOf(HOME)).toEqual(['ส่งเลย', 'แก้ข้อความ', 'เปลี่ยนเวลา', 'คัดลอก', 'ยกเลิกข้อความนี้']);
  await choose('ส่งเลย');
  expect(apiMock.sendScheduled.mock.calls).toEqual([['r1', 's-home']]);
  expect(rows()).toHaveLength(1);
  expect(toasts()).toEqual([]);
});

/** In the sheet that picks a time. */
const tonight = async () => {
  await click([...timeField()!.closest('[role="dialog"]')!.querySelectorAll('li button')].find((el) => el.textContent!.startsWith('คืนนี้'))!);
  await settle(700);
};

it('change the time: the sheet starts at the time it has, and the list shows the new one', async () => {
  await openWith([HOME, PAPERS]);
  await openList();
  await command(PAPERS, 'เปลี่ยนเวลา');
  await settle(700);
  expect(timeField()!.value).toBe('2026-12-30T08:00');
  await tonight();
  expect(apiMock.reschedule.mock.calls).toEqual([['r1', 's-papers', { sendAt: at(29, 20) }]]);
  expect(timeField()).toBeNull();
  expect(rowOf(PAPERS).textContent).toContain('วันนี้ 20:00');
  expect(toasts()).toEqual([]);
});

it('a time that can not be changed: the sheet stays, unless the message is gone', async () => {
  await openWith([HOME, PAPERS]);
  await openList();
  await command(PAPERS, 'เปลี่ยนเวลา');
  await settle(700);
  apiMock.reschedule.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
  await tonight();
  expect(toasts()).toEqual(['ตั้งเวลาไม่ได้ ลองอีกครั้ง']);
  expect(timeField()).not.toBeNull();
  // Cancelled on another device.
  server.waiting = [HOME];
  await tonight();
  expect(toasts()).toEqual(['ข้อความนี้ถูกยกเลิกไปแล้ว']);
  expect(timeField()).toBeNull();
  expect(rows()).toHaveLength(1);
  expect(inSheet()).toBe(true);

  await command(HOME, 'เปลี่ยนเวลา');
  await settle(700);
  server.waiting = [];
  server.sent = [msg(3, { id: HOME.id, senderId: 'me', text: HOME.text })];
  await tonight();
  expect(toasts()).toEqual(['ข้อความนี้ส่งไปแล้ว']);
  expect(timeField()).toBeNull();
  expect(sheet()).toBeNull();
});

it('cancel asks first', async () => {
  await openWith([HOME, PAPERS]);
  await openList();
  await command(HOME, 'ยกเลิกข้อความนี้');
  expect(question()!.textContent).toContain('ยกเลิกข้อความที่รอส่ง');
  expect(question()!.textContent).toContain('ข้อความนี้จะไม่ถูกส่ง และข้อความจะหายไป');
  expect(document.activeElement!.textContent!.trim()).toBe('เก็บไว้');
  await click(byRole('button', 'เก็บไว้')[0]!);
  await settle(700);
  expect(apiMock.cancelScheduled).not.toHaveBeenCalled();
  expect(rows()).toHaveLength(2);

  const reply = hang('cancelScheduled');
  await cancel(HOME);
  expect(apiMock.cancelScheduled.mock.calls).toEqual([['r1', 's-home']]);
  expect(rows()).toHaveLength(2);
  server.waiting = [PAPERS];
  await reply.ok();
  await settle(700);
  expect(rows()).toHaveLength(1);
  expect(sheet()!.textContent).not.toContain(HOME.text);
  // The row had the focus: the list has it now, not the page under it.
  expect(inSheet()).toBe(true);
  expect(toasts()).toEqual([]);
});

it('cancel that can not be known: says so and keeps the row', async () => {
  await openWith([HOME]);
  await openList();
  for (const why of [new ApiError(503, 'unavailable'), offline()]) {
    apiMock.cancelScheduled.mockRejectedValueOnce(why);
    if (!(why instanceof ApiError)) apiMock.scheduled.mockRejectedValueOnce(offline());
    await cancel(HOME);
    expect(toasts()).toEqual(['ยังยกเลิกไม่ได้ ลองอีกครั้ง']);
    expect(rows()).toHaveLength(1);
  }
  // It went out a moment ago.
  server.sent = [msg(3, { id: HOME.id, senderId: 'me', text: HOME.text })];
  server.waiting = [];
  await cancel(HOME);
  expect(toasts()).toEqual(['ข้อความนี้ส่งไปแล้ว']);
  expect(sheet()).toBeNull();
});

it.each([
  ['ส่งเลย', 'sendScheduled', 'ส่งไม่ได้ในตอนนี้ ลองอีกครั้ง'],
  ['ยกเลิกข้อความนี้', 'cancelScheduled', 'ยังยกเลิกไม่ได้ ลองอีกครั้ง'],
] as const)('%s that did not work, or on a message cancelled elsewhere, says so', async (name, call, words) => {
  const go = () => (name === 'ส่งเลย' ? command(HOME, name) : cancel(HOME));
  await openWith([HOME, PAPERS]);
  await openList();
  apiMock[call].mockRejectedValueOnce(new ApiError(503, 'unavailable'));
  await go();
  expect(toasts()).toEqual([words]);
  expect(rows()).toHaveLength(2);
  // It can be tried again; meanwhile another device cancelled it.
  server.waiting = [PAPERS];
  await go();
  expect(toasts()).toEqual(['ข้อความนี้ถูกยกเลิกไปแล้ว']);
  expect(rows()).toHaveLength(1);
});

it.each(['sending', 'unsure'] as const)('ส่งเลย that the system goes on trying (%s) says that, and not to send it again', async (state) => {
  await openWith([HOME, PAPERS]);
  await openList();
  apiMock.sendScheduled.mockImplementationOnce(async () => {
    server.waiting = [{ ...HOME, sendAt: clock.now, state }, PAPERS];
    throw new ApiError(503, 'unavailable');
  });
  await command(HOME, 'ส่งเลย');
  expect(toasts()).toEqual(['ยังส่งไม่ได้ ระบบกำลังลองให้ต่อ']);
  expect(rows()).toHaveLength(2);
});

it('while a command waits for its answer its row takes no other', async () => {
  await openWith([HOME, PAPERS]);
  await openList();
  const sending = hang('sendScheduled');
  await command(HOME, 'ส่งเลย');
  expect(rowOf(HOME).getAttribute('aria-disabled')).toBe('true');
  expect(await menuOf(HOME)).toEqual([]);
  expect(await menuOf(PAPERS)).not.toEqual([]);
  await sending.no(new ApiError(503, 'unavailable'));
  await settle(700);
  expect(rowOf(HOME).getAttribute('aria-disabled')).toBeNull();
});

it.each([
  ['send now', 'sendScheduled', 'worked'],
  ['send now', 'sendScheduled', 'refused'],
  ['cancel', 'cancelScheduled', 'worked'],
  ['cancel', 'cancelScheduled', 'refused'],
] as const)('%s pressed again, up to when the answer (%s, %s) is on screen: one command', async (what, call, how) => {
  await openWith([HOME, PAPERS]);
  await openList();
  await menuOf(HOME);
  const reply = hang(call);
  const press = (el: Element) => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  let target: Element = item(what === 'cancel' ? 'ยกเลิกข้อความนี้' : 'ส่งเลย');
  const row = rowOf(HOME);
  await act(async () => (press(target), press(target)));
  if (what === 'cancel') {
    await settle(700);
    expect(byRole('alertdialog')).toHaveLength(1);
    target = byRole('button', 'ยกเลิกข้อความ')[0]!;
    await act(async () => (press(target), press(target)));
    // Nor does a second question wait behind the first.
    await settle(700);
    expect(byRole('alertdialog')).toEqual([]);
  }
  expect(apiMock[call]).toHaveBeenCalledTimes(1);
  await act(async () => {
    if (how === 'worked') {
      server.waiting = [PAPERS];
      reply.raw().ok();
    } else reply.raw().no(new ApiError(503, 'unavailable'));
    for (let i = 0; i < 30; i++) {
      press(target);
      press(row);
      await Promise.resolve();
    }
  });
  await settle(700);
  expect(apiMock[call]).toHaveBeenCalledTimes(1);
  expect(byRole('alertdialog')).toEqual([]);
  expect(rows()).toHaveLength(how === 'worked' ? 1 : 2);
});

it('the last row gone closes the list, and the focus is not lost', async () => {
  await openWith([HOME]);
  bar()!.focus();
  await openList();
  await goesOut(HOME);
  await frames();
  expect(sheet()).toBeNull();
  expect(bar()).toBeNull();
  expect(document.activeElement!.tagName).toBe('H1');
  expect(toasts()).toEqual([]);

  await changed([PAPERS]);
  bar()!.focus();
  await openList();
  await cancel(PAPERS);
  await frames();
  expect(sheet()).toBeNull();
  expect(document.activeElement!.tagName).toBe('H1');
});

it('the last message goes out under the question: both go, and the focus is not lost', async () => {
  await openWith([HOME]);
  await openList();
  await command(HOME, 'ยกเลิกข้อความนี้');
  await goesOut(HOME);
  await settle(700);
  await frames();
  expect(question()).toBeUndefined();
  expect(sheet()).toBeNull();
  expect(apiMock.cancelScheduled).not.toHaveBeenCalled();
  expect(document.activeElement!.tagName).toBe('H1');
});

it('the last message goes out in the moment the list opens: nothing stays over the room', async () => {
  await openWith([HOME]);
  const message = msg(3, { id: HOME.id, senderId: 'me', text: HOME.text });
  await act(async () => {
    bar()!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    FakeWS.last.onmessage?.({ data: JSON.stringify({ t: 'events', roomId: 'r1', events: [{ cursor: 3, kind: 'message.created', message }] }) });
  });
  await settle(700);
  expect(sheet()).toBeNull();
  // Back is the room's again.
  await act(async () => nav.back());
  await settle(700);
  expect(nav.route).not.toEqual({ name: 'room', roomId: 'r1' });
});

it('the bar goes while it has the focus: the room keeps it', async () => {
  await openWith([HOME]);
  await act(async () => bar()!.focus());
  await changed([]);
  expect(document.activeElement!.tagName).toBe('H1');
});

it('offline: only copy', async () => {
  await openWith([HOME]);
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await act(async () => void window.dispatchEvent(new Event('offline')));
  await openList();
  expect(await menuOf(HOME)).toEqual(['คัดลอก']);
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await choose('คัดลอก');
  expect(write.mock.calls).toEqual([[HOME.text]]);
  expect(toasts()).toEqual(['คัดลอกแล้ว']);
});

it('closed room: only copy and cancel, the bar over the closed notice', async () => {
  await openWith([HOME], { summaries: [summary('r1', 2, { canSend: false })] });
  const notice = [...document.querySelectorAll('p')].find((p) => p.textContent!.includes('ยังไม่ได้เป็นเพื่อนกัน'))!;
  expect(bar()!.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await openList();
  expect(await menuOf(HOME)).toEqual(['คัดลอก', 'ยกเลิกข้อความนี้']);
});

it('back closes the question, then the list, and then leaves the room', async () => {
  await openWith([HOME]);
  await openList();
  await command(HOME, 'ยกเลิกข้อความนี้');
  await back();
  await settle(700);
  expect(question()).toBeUndefined();
  expect(sheet()).not.toBeNull();
  expect(apiMock.cancelScheduled).not.toHaveBeenCalled();
  await command(HOME, 'เปลี่ยนเวลา');
  await settle(700);
  await back();
  await settle(700);
  expect(timeField()).toBeNull();
  expect(sheet()).not.toBeNull();
  await back();
  await settle(700);
  expect(sheet()).toBeNull();
  expect(nav.route).toEqual({ name: 'room', roomId: 'r1' });
  // It opens again.
  await openList();
});

const openOptions = async () => {
  await act(async () => void byRole('button', 'ส่ง')[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await settle(300);
};
const openTime = async () => {
  await type('ไว้ก่อน');
  await openOptions();
  await choose('ตั้งเวลาส่ง…');
};
it.each([
  ['the list', openList],
  ['the sheet that picks a time', openTime],
])('messages arriving behind %s are not read until it closes', async (_, open) => {
  await openWith([HOME]);
  await open();
  await event({ cursor: 3, kind: 'message.created', message: msg(3) });
  await settle(2_000);
  expect(reads()).toEqual([]);
  await click(byRole('button', 'ปิด')[0]!);
  await settle(2_000);
  expect(reads()).toEqual([3]);
});

// ---- where the room scrolls ----

const scrollTo = (top: number) =>
  act(async () => {
    scroller()!.scrollTop = top;
    scroller()!.dispatchEvent(new Event('scroll'));
  });
const atEnd = () => list.scrollTop === contentHeight() - VIEW;
/** The message is on screen. */
const inView = (m: ScheduledMessage) => topOf(m.id) >= 0 && topOf(m.id) + 50 <= VIEW;
const closeList = async () => {
  await click(byRole('button', 'ปิด')[0]!);
  await settle(700);
  expect(sheet()).toBeNull();
};
/** The room with 60 messages, `items` waiting, read further up. */
async function readingUp(items: ScheduledMessage[], opts?: Parameters<typeof openRoom>[1]) {
  server.waiting = items;
  await openRoom(held(range(1, 60).map((s) => msg(s))), opts);
  cursor = 60;
  await scrollTo(500);
}

it.each([
  ['the answer first', 'the last one'],
  ['the answer first', 'others still wait'],
  ['the message first', 'the last one'],
  ['the message first', 'others still wait'],
])('ส่งเลย while reading further up: the room is at its end with the message (%s, %s)', async (order, left) => {
  await readingUp(left === 'the last one' ? [HOME] : [HOME, PAPERS]);
  await openList();
  const reply = hang('sendScheduled');
  await command(HOME, 'ส่งเลย');
  const answers = async () => {
    server.waiting = server.waiting.filter((m) => m !== HOME);
    await reply.ok();
    await settle(100);
  };
  if (order === 'the answer first') {
    await answers();
    await goesOut(HOME);
  } else {
    await goesOut(HOME);
    await answers();
  }
  if (left !== 'the last one') {
    // The friend writes as well: an ordinary send would have gone past that too.
    await event({ cursor: ++cursor, kind: 'message.created', message: msg(cursor) });
    await closeList();
  }
  expect(atEnd()).toBe(true);
  expect(inView(HOME)).toBe(true);
  // Only that once: the reader goes up again, and nothing brings them down.
  await scrollTo(700);
  await event({ cursor: ++cursor, kind: 'message.created', message: msg(cursor) });
  await settle(700);
  expect(list.scrollTop).toBe(700);
});

it('ส่งเลย, and the list is closed before the answer: at the end once it worked, and the message is followed', async () => {
  await readingUp([HOME, PAPERS]);
  await openList();
  const reply = hang('sendScheduled');
  await command(HOME, 'ส่งเลย');
  await closeList();
  expect(list.scrollTop).toBe(500);
  server.waiting = [PAPERS];
  await reply.ok();
  expect(atEnd()).toBe(true);
  await goesOut(HOME);
  expect(atEnd()).toBe(true);
  expect(inView(HOME)).toBe(true);
});

it('ส่งเลย that did not work leaves a reader further up', async () => {
  await readingUp([HOME, PAPERS]);
  await openList();
  apiMock.sendScheduled.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
  await command(HOME, 'ส่งเลย');
  await closeList();
  expect(list.scrollTop).toBe(500);
});

it('ส่งเลย from an older stretch of the room: the latest messages are back, at their end', async () => {
  const early = range(1, 40).map((s) => msg(s));
  apiMock.history.mockImplementation(async (_, q) => (q.aroundId ? early : []));
  server.waiting = [HOME, PAPERS];
  await openRoom(held(range(4_941, 5_000).map((s) => msg(s, s === 5_000 ? { replyToId: 'r1-m20' } : {}))));
  cursor = 5_000;
  await click(document.querySelector('[data-msg-id="r1-m5000"] button')!);
  await settle(700);
  await frames();
  expect(document.getElementById('msg-r1-m20')).not.toBeNull();
  expect(document.getElementById('msg-r1-m5000')).toBeNull();
  await openList();
  await command(HOME, 'ส่งเลย');
  await goesOut(HOME);
  await closeList();
  expect(document.getElementById('msg-r1-m20')).toBeNull();
  expect(atEnd()).toBe(true);
  expect(inView(HOME)).toBe(true);
});

it('ส่งเลย while a result of the search is shown: the search is over, as after any send', async () => {
  apiMock.search.mockResolvedValue({ messages: [msg(20)], more: false });
  await readingUp([HOME, PAPERS]);
  await click(byRole('button', 'ค้นหาในแชท')[0]!);
  const words = document.querySelector<HTMLInputElement>('input[aria-label="ค้นหาในแชท"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(words, 'ข้อความ');
    words.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  await settle(700);
  await click(document.querySelector('[data-search-results] li button')!);
  await settle(700);
  await frames();
  expect(document.querySelector('[data-search-results]')).toBeNull();
  expect(byRole('button', 'ปิดค้นหา')).toHaveLength(1);
  await openList();
  await command(HOME, 'ส่งเลย');
  await goesOut(HOME);
  await closeList();
  expect(byRole('button', 'ปิดค้นหา')).toEqual([]);
  expect(atEnd()).toBe(true);
  expect(inView(HOME)).toBe(true);
});

it('ส่งเลย leaves the reply or the edit in the composer alone', async () => {
  await readingUp([HOME, PAPERS, LATE]);
  await openMenu('r1-m20');
  await choose('ตอบกลับ');
  await type('ตอบอยู่');
  await openList();
  await command(HOME, 'ส่งเลย');
  await goesOut(HOME);
  await closeList();
  expect(context()).toContain('ตอบกลับ');
  expect(field().value).toBe('ตอบอยู่');
  expect(atEnd()).toBe(true);

  await edit(PAPERS);
  await type('กำลังแก้');
  await scrollTo(500);
  await openList();
  await command(LATE, 'ส่งเลย');
  await goesOut(LATE);
  await closeList();
  expect(context()).toBe('แก้ข้อความที่รอส่ง · พ. 30 ธ.ค. 08:00');
  expect(field().value).toBe('กำลังแก้');
  expect(atEnd()).toBe(true);
});

it('ส่งเลย on the message that is being edited, and the room has it before the answer: at the end all the same', async () => {
  await readingUp([HOME, PAPERS]);
  await edit(HOME);
  await type('ของใหม่');
  await scrollTo(500);
  await openList();
  const reply = hang('sendScheduled');
  await command(HOME, 'ส่งเลย');
  await goesOut(HOME);
  await reply.ok();
  await closeList();
  expect(context()).toBe('กำลังแก้ไขข้อความ');
  expect(field().value).toBe('ของใหม่');
  expect(atEnd()).toBe(true);
  expect(inView(HOME)).toBe(true);
});

it('a message that goes out by itself is on screen for who reads the end, behind the list too; a reader further up stays there', async () => {
  server.waiting = [HOME, PAPERS, LATE];
  await openRoom(held(range(1, 60).map((s) => msg(s))));
  cursor = 60;
  expect(atEnd()).toBe(true);
  await openList();
  await goesOut(HOME);
  await click(byRole('button', 'ปิด')[0]!);
  await settle(700);
  expect(atEnd()).toBe(true);

  await scrollTo(500);
  await openList();
  await goesOut(PAPERS);
  await click(byRole('button', 'ปิด')[0]!);
  await settle(700);
  expect(list.scrollTop).toBe(500);
  // The last one, and with no list over the room: the bar goes with it.
  await goesOut(LATE);
  expect(bar()).toBeNull();
  expect(list.scrollTop).toBe(500);
});

// ---- editing one ----

it('editing: the draft comes back after saving or cancelling', async () => {
  await openWith([HOME]);
  await type('ร่างเดิม');
  await edit(HOME);
  expect(context()).toBe('แก้ข้อความที่รอส่ง · วันนี้ 20:00');
  expect(field().value).toBe(HOME.text);
  expect(document.activeElement).toBe(field());
  await click(byRole('button', 'ยกเลิกการแก้ไข')[0]!);
  expect(context()).toBeNull();
  expect(field().value).toBe('ร่างเดิม');
  expect(apiMock.reschedule).not.toHaveBeenCalled();

  await edit(HOME);
  await type('ถึงบ้านแล้วโทรมานะ');
  await pressSave();
  expect(apiMock.reschedule.mock.calls).toEqual([['r1', 's-home', { text: 'ถึงบ้านแล้วโทรมานะ' }]]);
  expect(context()).toBeNull();
  expect(field().value).toBe('ร่างเดิม');
  expect(toasts()).toEqual([]);
  expect(changesSent()).toEqual([]);
  await openList();
  expect(rows()[0]!.textContent).toContain('ถึงบ้านแล้วโทรมานะ');
});

it('saved unchanged: nothing is sent', async () => {
  await openWith([HOME]);
  await edit(HOME);
  await pressSave();
  expect(apiMock.reschedule).not.toHaveBeenCalled();
  expect(context()).toBeNull();
});

it('the bar of the edit shows the time as it is now', async () => {
  await openWith([HOME]);
  await edit(HOME);
  await changed([{ ...HOME, sendAt: at(29, 21) }]);
  expect(context()).toBe('แก้ข้อความที่รอส่ง · วันนี้ 21:00');
});

it('saving waits for the answer: the mode stays, and a second press does nothing', async () => {
  await openWith([HOME]);
  await edit(HOME);
  await type('ของใหม่');
  const reply = hang('reschedule');
  const button = save();
  const press = () => void button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await act(async () => (press(), press()));
  await settle(700);
  expect(context()).toBe('แก้ข้อความที่รอส่ง · วันนี้ 20:00');
  // What would be typed now would go with the mode.
  expect(field().readOnly).toBe(true);
  await act(async () => {
    server.waiting = [{ ...HOME, text: 'ของใหม่' }];
    reply.raw().ok();
    for (let i = 0; i < 30; i++) {
      press();
      await Promise.resolve();
    }
  });
  await settle(700);
  expect(apiMock.reschedule).toHaveBeenCalledTimes(1);
  expect(context()).toBeNull();
  expect(field().readOnly).toBe(false);
  expect(changesSent()).toEqual([]);
});

it('an edit that did not work stays open with what was typed, and can be saved again', async () => {
  await openWith([HOME]);
  await edit(HOME);
  await type('ของใหม่');
  apiMock.reschedule.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
  await pressSave();
  expect(toasts()).toEqual(['ทำไม่สำเร็จ ลองอีกครั้ง']);
  expect(context()).toBe('แก้ข้อความที่รอส่ง · วันนี้ 20:00');
  expect(field().value).toBe('ของใหม่');
  await pressSave();
  expect(apiMock.reschedule).toHaveBeenCalledTimes(2);
  expect(context()).toBeNull();
  await settle(700);
  expect(toasts()).toEqual([]);
});

/** It is an ordinary edit now: the words are still there, and saving them is the room's own edit. */
async function editsTheSentOne(id: string, words: string) {
  expect(toasts()).toEqual(['ข้อความนี้ส่งไปแล้ว']);
  expect(context()).toBe('กำลังแก้ไขข้อความ');
  expect(field().value).toBe(words);
  expect(field().readOnly).toBe(false);
  const calls = apiMock.reschedule.mock.calls.length;
  await pressSave();
  expect(changesSent()).toEqual([{ t: 'edit', roomId: 'r1', id, text: words }]);
  expect(apiMock.reschedule).toHaveBeenCalledTimes(calls);
  expect(context()).toBeNull();
  expect(field().value).toBe('ร่างเดิม');
}

it('it is sent while being edited', async () => {
  await openWith([HOME]);
  await type('ร่างเดิม');
  await edit(HOME);
  await type('ของใหม่');
  await goesOut(HOME);
  // The list follows a moment later.
  await changed([]);
  await editsTheSentOne(HOME.id, 'ของใหม่');
});

it('it goes from the list before the room has it: not taken for cancelled', async () => {
  await openWith([HOME]);
  await type('ร่างเดิม');
  await edit(HOME);
  await type('ของใหม่');
  server.sent = [msg(3, { id: HOME.id, senderId: 'me', text: HOME.text })];
  await changed([]);
  await event({ cursor: 3, kind: 'message.created', message: server.sent[0]! });
  await settle(700);
  await editsTheSentOne(HOME.id, 'ของใหม่');
});

it.each(['the answer first', 'the message first'])('it is sent while the edit is being saved (%s): one change, one toast', async (order) => {
  await openWith([HOME]);
  await type('ร่างเดิม');
  await edit(HOME);
  await type('ของใหม่');
  const reply = hang('reschedule');
  await pressSave();
  server.waiting = [];
  server.sent = [msg(3, { id: HOME.id, senderId: 'me', text: HOME.text })];
  const arrives = () => event({ cursor: 3, kind: 'message.created', message: server.sent[0]! });
  const refused = () => reply.no(new ApiError(404, 'not_found'));
  await (order === 'the answer first' ? refused() : arrives());
  await settle(100);
  expect(context()).toBe('กำลังแก้ไขข้อความ');
  // The first toast is gone by the time the other of the two comes.
  await settle(10_000);
  expect(toasts()).toEqual([]);
  await (order === 'the answer first' ? arrives() : refused());
  await settle(100);
  expect(toasts()).toEqual([]);
  expect(field().value).toBe('ของใหม่');
  await pressSave();
  expect(changesSent()).toEqual([{ t: 'edit', roomId: 'r1', id: HOME.id, text: 'ของใหม่' }]);
});

it('saved just in time, and the message arrives before the answer: the edit is over, with no word', async () => {
  await openWith([HOME]);
  await type('ร่างเดิม');
  await edit(HOME);
  await type('ของใหม่');
  const reply = hang('reschedule');
  await pressSave();
  await goesOut({ ...HOME, text: 'ของใหม่' });
  server.waiting = [];
  await reply.ok();
  await settle(100);
  expect(toasts()).toEqual([]);
  expect(context()).toBeNull();
  expect(field().value).toBe('ร่างเดิม');
});

it('it is cancelled elsewhere while being edited', async () => {
  await openWith([HOME, PAPERS]);
  await type('ร่างเดิม');
  await edit(HOME);
  await type('ของใหม่');
  await changed([PAPERS]);
  expect(toasts()).toEqual(['ข้อความนี้ถูกยกเลิกไปแล้ว']);
  expect(context()).toBeNull();
  expect(field().value).toBe('ร่างเดิม');

  // Found out by the save.
  await edit(PAPERS);
  await type('ของใหม่');
  server.waiting = [];
  await pressSave();
  await settle(700);
  expect(toasts()).toEqual(['ข้อความนี้ถูกยกเลิกไปแล้ว']);
  expect(context()).toBeNull();
  expect(field().value).toBe('ร่างเดิม');
});

it('cancelled here while being edited: the edit is over, with no word', async () => {
  await openWith([HOME, PAPERS]);
  await type('ร่างเดิม');
  await edit(HOME);
  await openList();
  await cancel(HOME);
  await settle(700);
  expect(toasts()).toEqual([]);
  expect(context()).toBeNull();
  expect(field().value).toBe('ร่างเดิม');
});

it('another message is edited before the answer: that edit is left alone', async () => {
  await openWith([HOME, PAPERS]);
  await edit(HOME);
  await type('ของใหม่');
  const reply = hang('reschedule');
  await pressSave();
  await openMenu('r1-m2');
  await choose('แก้ไข');
  await type('อีกข้อความ');
  await reply.ok();
  await settle(100);
  expect(context()).toBe('กำลังแก้ไขข้อความ');
  expect(field().value).toBe('อีกข้อความ');
});

// ---- rooms ----

const twoRooms = {
  width: 1060,
  summaries: [summary('r1', 2), summary('r2', 1, { peer: { ...mint, userId: 'u3', profileName: 'Bo', roomId: 'r2' } })],
  states: { r2: held([msg(1, {}, 'r2')]) },
};
const goTo = async (roomId: string) => {
  await act(async () => nav.push({ name: 'room', roomId }));
  await settle(700);
  expect(nav.route).toEqual({ name: 'room', roomId });
};

it('switching rooms while waiting for an answer', async () => {
  apiMock.scheduled.mockImplementation(async (roomId) => (roomId === 'r1' ? answer() : { items: [] }));
  await openWith([HOME], twoRooms);
  await type('ร่างของห้องแรก');
  await edit(HOME);
  await type('ของใหม่');
  const saving = hang('reschedule');
  await pressSave();
  await goTo('r2');
  expect(context()).toBeNull();
  expect(bar()).toBeNull();
  await type('ร่างของห้องสอง');
  await saving.no(new ApiError(503, 'unavailable'));
  await settle(700);
  expect(field().value).toBe('ร่างของห้องสอง');
  expect(toasts()).toEqual([]);
  await goTo('r1');
  expect(field().value).toBe('ร่างของห้องแรก');
  expect(context()).toBeNull();

  // The list and its question do not follow to the other room either.
  await openList();
  const cancelling = hang('cancelScheduled');
  await cancel(HOME);
  await goTo('r2');
  expect(sheet()).toBeNull();
  await cancelling.no(new ApiError(503, 'unavailable'));
  await settle(700);
  expect(toasts()).toEqual([]);
  expect(field().value).toBe('ร่างของห้องสอง');
  await goTo('r1');
  await openList();
  await command(HOME, 'ยกเลิกข้อความนี้');
  expect(question()).toBeDefined();
  await goTo('r2');
  expect(question()).toBeUndefined();
  await goTo('r1');
  expect(apiMock.cancelScheduled).toHaveBeenCalledTimes(1);

  // Words of the first room, scheduled while the second is open: its draft is empty on coming back.
  await openTime();
  let done!: (v: { items: ScheduledMessage[] }) => void;
  apiMock.schedule.mockReturnValueOnce(new Promise((ok) => (done = ok)));
  await tonight();
  await goTo('r2');
  await act(async () => done(answer()));
  await settle(700);
  expect(field().value).toBe('ร่างของห้องสอง');
  expect(timeField()).toBeNull();
  await goTo('r1');
  expect(field().value).toBe('');
});

// ---- opened from the activity row or its push ----

const listRoute = () => ({ name: 'room', roomId: 'r1', scheduled: true }) as const;
let worker: EventTarget;
/** A push is tapped while the app is open: the worker asks the window to go there. */
const pushed = async (url = '/r/r1/scheduled') => {
  await act(async () => void worker.dispatchEvent(new MessageEvent('message', { data: { t: 'open', url } })));
  await settle(1_000);
};
const closeSheet = async () => {
  await click(byRole('button', 'ปิด')[0]!);
  await settle(700);
  expect(sheet()).toBeNull();
};

describe('opening from the row or a push', () => {
  beforeEach(() => {
    worker = new EventTarget();
    Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true });
    return () => void delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });

  it('shows the list once, and again when the same notice is opened again', async () => {
    await openWith([LATE]);
    expect(sheet()).toBeNull();
    await pushed();
    expect(rows()).toHaveLength(1);
    await closeSheet();
    await changed([LATE, HOME]);
    expect(sheet()).toBeNull();
    // The room is on screen already.
    await pushed();
    expect(rows()).toHaveLength(2);
    // Another push while the list is up: closing it once is enough.
    await pushed();
    await closeSheet();
    await changed([LATE]);
    expect(sheet()).toBeNull();
  });

  it('waits for the list to load, and opens when it does', async () => {
    await openWith([LATE], twoRooms);
    apiMock.scheduled.mockImplementation(async () => {
      throw offline();
    });
    await goTo('r2');
    await pushed();
    expect(nav.route).toMatchObject({ roomId: 'r1' });
    expect(sheet()).toBeNull();
    apiMock.scheduled.mockImplementation(async () => answer());
    await changed([LATE]);
    expect(rows()).toHaveLength(1);
  });

  it('not once the room was left', async () => {
    await openWith([LATE], twoRooms);
    apiMock.scheduled.mockImplementation(async () => {
      throw offline();
    });
    await pushed();
    await goTo('r2');
    apiMock.scheduled.mockImplementation(async () => answer());
    await changed([LATE]);
    await goTo('r1');
    expect(sheet()).toBeNull();
  });

  it('waits for a sheet the reader has opened meanwhile to close', async () => {
    await openWith([LATE]);
    await type('ไว้ก่อน');
    apiMock.scheduled.mockImplementation(async () => {
      throw offline();
    });
    await pushed();
    await openOptions();
    await choose('ตั้งเวลาส่ง…');
    apiMock.scheduled.mockImplementation(async () => answer());
    await changed([LATE]);
    expect(sheet()).toBeNull();
    await click(byRole('button', 'ปิด')[0]!);
    await settle(1_000);
    expect(rows()).toHaveLength(1);
  });

  /** The notice is tapped and its list does not come; `meanwhile`, and then it does. */
  async function late(meanwhile: () => Promise<unknown>) {
    apiMock.scheduled.mockImplementation(async () => {
      throw offline();
    });
    await pushed();
    await meanwhile();
    apiMock.scheduled.mockImplementation(async () => answer());
    await changed([LATE]);
  }

  it('not once ten seconds have gone by', async () => {
    await openWith([LATE]);
    await late(() => settle(8_000));
    expect(rows()).toHaveLength(1);
    await closeSheet();
    await late(() => settle(9_500));
    expect(sheet()).toBeNull();
    await settle(20_000);
    expect(sheet()).toBeNull();
  });

  it('not once the reader types', async () => {
    await openWith([LATE]);
    await late(() => type('กำลังพิมพ์'));
    expect(sheet()).toBeNull();
    // The next notice asks anew.
    await pushed();
    expect(rows()).toHaveLength(1);
  });

  it.each([
    ['the options of the send button', openOptions],
    ['the menu of files', () => click(byRole('button', 'แนบไฟล์')[0]!)],
  ])("waits for the composer's menus: %s", async (_, open) => {
    await openWith([LATE]);
    await type('ไว้ก่อน');
    await late(async () => {
      await open();
      await settle(300);
      expect(items()).not.toEqual([]);
    });
    expect(sheet()).toBeNull();
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    await settle(1_000);
    expect(items()).toEqual([]);
    expect(rows()).toHaveLength(1);
  });

  it('waits for the sheet that sets a password', async () => {
    ME.hasPassword = false;
    try {
      await openWith([LATE]);
      await late(async () => {
        await click(byRole('button', 'ตั้งเลย')[0]!);
        await settle(700);
      });
      expect(byRole('dialog').map((d) => d.textContent)).toEqual([expect.stringContaining('ตั้งรหัสผ่าน')]);
      expect(sheet()).toBeNull();
      await click(byRole('button', 'ปิด')[0]!);
      await settle(1_000);
      expect(rows()).toHaveLength(1);
    } finally {
      ME.hasPassword = true;
    }
  });

  it('shows the list when the app starts at the address of the notice', async () => {
    await openWith([LATE, HOME], { route: parsePath('/r/r1/scheduled')! });
    expect(rows()).toHaveLength(2);
    await closeSheet();
    await changed([LATE]);
    expect(sheet()).toBeNull();
    // The room is under it, as from anywhere else.
    await act(async () => nav.back());
    await settle(700);
    expect(nav.route).not.toMatchObject({ name: 'room' });
  });

  it('nothing, and nothing said, when nothing waits any more', async () => {
    await openWith([LATE]);
    // Dealt with on another device, which this one has not heard of.
    server.waiting = [];
    await pushed();
    expect(sheet()).toBeNull();
    expect(toasts()).toEqual([]);
    await changed([HOME]);
    expect(sheet()).toBeNull();
  });

  it('an answer from before the notice does not say that nothing waits', async () => {
    await openWith([]);
    // It failed while this device heard nothing.
    server.waiting = [LATE];
    await pushed();
    expect(rows()).toHaveLength(1);
  });

  it('a page over the room does not bring it back on the way back', async () => {
    await openWith([LATE]);
    // From another screen, so it is the list's route that stays under the page.
    await pushed('/activity');
    await pushed();
    expect(nav.route).toEqual(listRoute());
    await closeSheet();
    await act(async () => nav.push({ name: 'friend', userId: 'u2' }));
    await settle(700);
    // The browser is back on the room's entry.
    await act(async () => {
      history.replaceState({ nullChatNav: 1 }, '', '/r/r1');
      window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    });
    await settle(1_000);
    expect(nav.route).toEqual(listRoute());
    expect(bar()).not.toBeNull();
    expect(sheet()).toBeNull();
  });

  it('closes the picture over the room and shows the list', async () => {
    await openWith([LATE]);
    await pushed();
    await closeSheet();
    await act(async () => nav.push({ name: 'viewer', roomId: 'r1', attachmentId: 'a1' }));
    await settle(700);
    await pushed();
    expect(nav.route).toMatchObject({ name: 'room' });
    expect(rows()).toHaveLength(1);
  });

  it('the row of a deleted friend still reaches the room and its list', async () => {
    apiMock.activity.mockResolvedValue({
      items: [{
        id: 'a1', kind: 'schedule.failed', createdAt: clock.now - 60_000, refId: LATE.id, data: { roomId: 'r1' }, resolution: null, resolvedAt: null,
        actor: { userId: 'u2', username: '', profileName: '', avatarId: null, isFriend: false },
      }],
      seenAt: 0, unseen: 1, hasMore: false,
    });
    const gone = summary('r1', 2, { canSend: false, peer: { ...mint, username: '', profileName: '' } });
    await openWith([LATE], { summaries: [gone] });
    await pushed('/activity');
    const row = () => byRole('button', /ส่งข้อความที่ตั้งเวลาไว้ไม่ได้/)[0]!;
    await vi.waitFor(() => expect(row()).toBeDefined());
    await click(row());
    await settle(1_000);
    expect(nav.route).toMatchObject({ name: 'room', roomId: 'r1' });
    expect(await menuOf(LATE)).toEqual(['คัดลอก', 'ยกเลิกข้อความนี้']);
    apiMock.activity.mockResolvedValue({ items: [], seenAt: 0, unseen: 0, hasMore: false });
  });
});
