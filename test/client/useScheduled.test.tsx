import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMock, connect, drop, event, FakeWS, held, leave, msg, nav, openRoom, receive, settle, summary, toasts } from './roomHarness';
import { ApiError } from '@/client/api';
import { noteServerTime, resetClock, serverNow } from '@/client/clock';
import type { PreparedFile } from '@/client/files/resize';
import { quickTimes } from '@/client/lib/schedule';
import type { RoomActions, RoomsData } from '@/client/rooms';
import type { ClientMsg, ScheduledMessage } from '@/shared/protocol';

/** The room's commands and data as the shell has them (the sheet that schedules: scheduleSheet.test.tsx). */
const probe = vi.hoisted(() => ({ actions: null as unknown, data: null as unknown }));
vi.mock('@/client/rooms', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/client/rooms')>();
  return {
    ...real,
    useRoomActions: () => (probe.actions = real.useRoomActions()) as RoomActions,
    // The composer answers `settledSchedule` the moment it is set (scheduleSheet.test.tsx): kept from it, the tests can look at it.
    useRoomsData: () => {
      const data = real.useRoomsData();
      probe.data = data;
      return { ...data, settledSchedule: () => undefined };
    },
  };
});
vi.mock('@/client/files/upload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/files/upload')>()),
  uploadOne: async () => 'att-1',
}));

type SendFrame = Extract<ClientMsg, { t: 'send' }>;
const actions = () => probe.actions as RoomActions;
const waiting = (roomId = 'r1') => (probe.data as RoomsData).scheduled(roomId);
const sends = () =>
  FakeWS.all
    .flatMap((ws) => ws.sent)
    .filter((s) => s !== 'ping')
    .map((s) => JSON.parse(s) as SendFrame)
    .filter((f) => f.t === 'send');

const LATER = new Date(2027, 0, 5, 9, 0).getTime();
const row = (over: Partial<ScheduledMessage> = {}): ScheduledMessage => ({
  id: 's1', roomId: 'r1', text: 'ถึงบ้านแล้ว', replyToId: null, sendAt: LATER, createdAt: LATER - 1000, state: 'waiting', ...over,
});
const offline = () => new TypeError('offline');
/** Runs a command and lets what it starts finish. */
async function run<T>(command: () => Promise<T>): Promise<T> {
  let out!: T;
  await act(async () => void (out = await command()));
  return out;
}
const schedule = (text = 'ถึงบ้านแล้ว', sendAt = LATER) => run(() => actions().schedule('r1', text, sendAt));
const idOf = (call: number) => apiMock.schedule.mock.calls[call]![1];
/** A schedule whose answer and whose list are both lost. */
async function scheduleUnknown(): Promise<string> {
  apiMock.schedule.mockRejectedValueOnce(offline());
  apiMock.scheduled.mockRejectedValueOnce(offline());
  expect(await schedule()).toBe('unknown');
  return idOf(apiMock.schedule.mock.calls.length - 1);
}
const open = () => openRoom(held([msg(1)]));
/** The room opened with `items` waiting in it. */
async function openWith(...items: ScheduledMessage[]) {
  apiMock.scheduled.mockResolvedValue({ items });
  await open();
}

beforeEach(() => {
  apiMock.sentTexts.mockReset().mockResolvedValue([]);
});

it('loads on opening the room, on reconnecting and on scheduled.changed', async () => {
  await open();
  expect(apiMock.scheduled).toHaveBeenCalledTimes(1);
  expect(apiMock.scheduled).toHaveBeenLastCalledWith('r1');
  await drop();
  await settle(5_000);
  await connect();
  await settle();
  expect(apiMock.scheduled).toHaveBeenCalledTimes(2);
  apiMock.scheduled.mockResolvedValue({ items: [row()] });
  await receive({ t: 'scheduled.changed', roomId: 'r1' });
  await settle(100);
  expect(apiMock.scheduled).toHaveBeenCalledTimes(3);
  expect(waiting()).toEqual([row()]);
  await receive({ t: 'scheduled.changed', roomId: 'r9' });
  await settle(100);
  expect(apiMock.scheduled).toHaveBeenCalledTimes(3);
});

it('changes that come while the list is being asked for make one more request', async () => {
  await open();
  let answer!: (v: { items: ScheduledMessage[] }) => void;
  apiMock.scheduled.mockReturnValueOnce(new Promise((r) => (answer = r)));
  for (let i = 0; i < 3; i++) await receive({ t: 'scheduled.changed', roomId: 'r1' });
  await act(async () => answer({ items: [] }));
  await settle(100);
  expect(apiMock.scheduled).toHaveBeenCalledTimes(3);
});

it('a list asked for before a command answered does not undo it', async () => {
  await openWith(row());
  let answer!: (v: { items: ScheduledMessage[] }) => void;
  apiMock.scheduled.mockReturnValueOnce(new Promise((r) => (answer = r)));
  await receive({ t: 'scheduled.changed', roomId: 'r1' });
  expect(await run(() => actions().cancelScheduled('r1', 's1'))).toBe('done');
  apiMock.scheduled.mockResolvedValue({ items: [] });
  await act(async () => answer({ items: [row()] }));
  expect(waiting()).toEqual([]);
});

it('a list that was out of date when it came is asked for again', async () => {
  await openWith(row(), row({ id: 's2' }));
  let old!: (v: { items: ScheduledMessage[] }) => void;
  apiMock.scheduled.mockReturnValueOnce(new Promise((r) => (old = r)));
  // Another device cancels s2 while this one cancels s1: the answer to that was made before.
  await receive({ t: 'scheduled.changed', roomId: 'r1' });
  apiMock.cancelScheduled.mockResolvedValueOnce({ items: [row({ id: 's2' })] });
  expect(await run(() => actions().cancelScheduled('r1', 's1'))).toBe('done');
  apiMock.scheduled.mockResolvedValue({ items: [] });
  await act(async () => old({ items: [] }));
  expect(waiting()).toEqual([]);
});

it('a message that is in the room is not listed as waiting', async () => {
  await openWith(row());
  expect(waiting()).toHaveLength(1);
  await event({ cursor: 2, kind: 'message.created', message: msg(2, { id: 's1', senderId: 'me' }) });
  expect(waiting()).toEqual([]);
});

it('schedules the trimmed text with the reply, and lists what the server answers', async () => {
  await open();
  apiMock.schedule.mockResolvedValueOnce({ items: [row()] });
  expect(await run(() => actions().schedule('r1', '  ถึงบ้านแล้ว ', LATER, 'r1-m1'))).toBe('done');
  expect(apiMock.schedule).toHaveBeenCalledWith('r1', expect.any(String), { text: 'ถึงบ้านแล้ว', sendAt: LATER, replyToId: 'r1-m1' });
  expect(waiting()).toEqual([row()]);
  expect(await schedule('   ')).toBe('failed');
  expect(apiMock.schedule).toHaveBeenCalledTimes(1);
});

describe('no answer: the list decides', () => {
  it.each([
    ['no answer', offline()],
    ['500', new ApiError(500)],
    ['503', new ApiError(503, 'unavailable')],
  ])('%s', async (_, error) => {
    await open();
    apiMock.schedule.mockRejectedValue(error);
    apiMock.scheduled.mockImplementationOnce(async () => ({ items: [row({ id: idOf(0) })] }));
    expect(await schedule()).toBe('done');
    expect(waiting()).toHaveLength(1);
    apiMock.scheduled.mockResolvedValueOnce({ items: [] });
    expect(await schedule()).toBe('failed');
    apiMock.scheduled.mockRejectedValueOnce(offline());
    expect(await schedule()).toBe('unknown');
    // `done` let go of the first id; a list without the message does not, as the request may still arrive.
    expect(idOf(1)).not.toBe(idOf(0));
    expect(idOf(2)).toBe(idOf(1));
  });

  it('the row with another text or time is not this one', async () => {
    await open();
    apiMock.schedule.mockRejectedValue(offline());
    apiMock.scheduled.mockImplementationOnce(async () => ({ items: [row({ id: idOf(0), text: 'ของเก่า' })] }));
    expect(await schedule()).toBe('failed');
    apiMock.scheduled.mockImplementationOnce(async () => ({ items: [row({ id: idOf(1), sendAt: LATER + 60_000 })] }));
    expect(await schedule()).toBe('failed');
  });
});

it('trying again uses the same id, a sure answer lets go of it', async () => {
  await open();
  const id = await scheduleUnknown();
  expect(await scheduleUnknown()).toBe(id);
  expect(await schedule()).toBe('done');
  expect(idOf(2)).toBe(id);
  await schedule();
  expect(idOf(3)).not.toBe(id);
  for (const [error, outcome] of [
    [new ApiError(409, 'full'), 'full'],
    [new ApiError(409, 'sent'), 'sent'],
    [new ApiError(400, 'invalid'), 'failed'],
  ] as const) {
    apiMock.schedule.mockRejectedValueOnce(error);
    expect(await schedule()).toBe(outcome);
    const refused = idOf(apiMock.schedule.mock.calls.length - 1);
    await schedule();
    expect(idOf(apiMock.schedule.mock.calls.length - 1)).not.toBe(refused);
  }
});

const file: PreparedFile = {
  kind: 'file', blob: new Blob([new Uint8Array(4)]), thumb: null, placeholder: null, width: null, height: null, durationMs: null, name: 'a.pdf', mime: 'application/pdf',
};
const sendText = async (text: string) => {
  await act(async () => void actions().send('r1', text));
  await settle(100);
};
/** The list loaded again, as the server's hint makes it. */
const reload = async (...items: ScheduledMessage[]) => {
  apiMock.scheduled.mockResolvedValueOnce({ items });
  await receive({ t: 'scheduled.changed', roomId: 'r1' });
  await settle(100);
};
const cancelled = () => apiMock.cancelScheduled.mock.calls.map(([, id]) => id);

const settledText = (roomId = 'r1') => (probe.data as RoomsData).settledSchedule(roomId);
/** The message of `id` is in the room, as after its time. */
const arrives = (id: string, over: Parameters<typeof msg>[1] = {}) =>
  event({ cursor: 2, kind: 'message.created', message: msg(2, { id, senderId: 'me', text: 'ถึงบ้านแล้ว', ...over }) });

describe('while nobody knows whether the schedule got through', () => {
  it('the same words sent: that id, and the schedule is taken back', async () => {
    await open();
    const id = await scheduleUnknown();
    await sendText('  ถึงบ้านแล้ว ');
    expect(sends().map((f) => f.id)).toEqual([id]);
    expect(cancelled()).toEqual([id]);
    expect(toasts()).toEqual([]);
    expect(settledText()).toBeUndefined();
    // Chat frames go one at a time: the next waits for this one's ack.
    await receive({ t: 'ack', id, seq: 2, createdAt: 2 });
    await sendText('ถึงบ้านแล้ว');
    expect(sends()[1]!.id).not.toBe(id);
    expect(cancelled()).toEqual([id]);
  });

  it('the same words scheduled again, for any time: that id', async () => {
    await open();
    const id = await scheduleUnknown();
    await schedule(' ถึงบ้านแล้ว', LATER + 60_000);
    expect(idOf(1)).toBe(id);
    expect(cancelled()).toEqual([]);
  });

  it('other words sent: a new id, and the old one is taken back', async () => {
    await open();
    const id = await scheduleUnknown();
    await sendText('ถึงบ้านแล้วนะ');
    expect(sends()).toHaveLength(1);
    expect(sends()[0]!.id).not.toBe(id);
    expect(cancelled()).toEqual([id]);
  });

  it('other words scheduled: a new id, and the old one is taken back', async () => {
    await open();
    const id = await scheduleUnknown();
    apiMock.schedule.mockRejectedValueOnce(offline());
    apiMock.scheduled.mockRejectedValueOnce(offline());
    expect(await schedule('คำใหม่')).toBe('unknown');
    const next = idOf(1);
    expect(next).not.toBe(id);
    expect(cancelled()).toEqual([id]);
    // The new id stands for the new words.
    await sendText('คำใหม่');
    expect(sends()[0]!.id).toBe(next);
    expect(cancelled()).toEqual([id, next]);
  });

  it('files, even with the same words as caption: new ids, and the old one is taken back', async () => {
    await open();
    const id = await scheduleUnknown();
    // More than one message's worth.
    await act(async () => void actions().sendFiles('r1', Array.from({ length: 11 }, () => file), 'ถึงบ้านแล้ว'));
    await settle(100);
    await receive({ t: 'ack', id: sends()[0]!.id, seq: 2, createdAt: 2 });
    await settle(100);
    expect(sends()).toHaveLength(2);
    expect(sends().map((f) => f.id)).not.toContain(id);
    expect(cancelled()).toEqual([id]);
  });
});

describe('the room or a list answers the question', () => {
  /** Lets go, takes nothing back, and whatever is sent next is another message. */
  async function letGo(id: string, words = 'ถึงบ้านแล้ว') {
    expect(settledText()).toEqual({ id, text: 'ถึงบ้านแล้ว' });
    await sendText(words);
    expect(sends().map((f) => f.id)).toHaveLength(1);
    expect(sends()[0]!.id).not.toBe(id);
    expect(cancelled()).toEqual([]);
    expect(settledText()).toBeUndefined();
  }

  it('it goes out at its time and its event arrives', async () => {
    await open();
    const id = await scheduleUnknown();
    await arrives(id);
    await letGo(id);
  });

  it('it goes out and is unsent before this device has it', async () => {
    await open();
    const id = await scheduleUnknown();
    await event({ cursor: 2, kind: 'message.deleted', id, deletedAt: 3 });
    await letGo(id);
  });

  it.each([
    ['as it was asked for', {}],
    ['at another time', { sendAt: LATER + 60_000 }],
    ['with other words, edited on another device', { text: 'แก้แล้ว' }],
  ])('a list shows it waiting %s', async (_, over) => {
    await open();
    const id = await scheduleUnknown();
    await reload(row({ id, ...over }));
    await letGo(id);
    expect(waiting()).toEqual([row({ id, ...over })]);
  });

  it('files leave a row that a list has shown alone', async () => {
    await open();
    const id = await scheduleUnknown();
    await reload(row({ id }));
    await act(async () => void actions().sendFiles('r1', [file], 'ถึงบ้านแล้ว'));
    await settle(100);
    expect(cancelled()).toEqual([]);
    expect(waiting()).toEqual([row({ id })]);
  });

  it('an edit made here that gets no answer, then the old words from the field', async () => {
    await open();
    const id = await scheduleUnknown();
    await reload(row({ id }));
    apiMock.reschedule.mockRejectedValueOnce(offline());
    apiMock.scheduled.mockRejectedValueOnce(offline());
    expect(await run(() => actions().reschedule('r1', id, { text: 'แก้แล้ว' }))).toBe('unknown');
    await letGo(id);
  });

  it('an edited row goes out before any list shows it: the old words are a message of their own', async () => {
    await open();
    const id = await scheduleUnknown();
    await arrives(id, { text: 'แก้แล้ว' });
    await letGo(id);
  });

  it('a list that lands while the schedule is on its way does not decide', async () => {
    await open();
    let answer!: (v: { items: ScheduledMessage[] }) => void;
    apiMock.schedule.mockReturnValueOnce(new Promise((r) => (answer = r)));
    let outcome!: Promise<string>;
    await act(async () => void (outcome = actions().schedule('r1', 'ถึงบ้านแล้ว', LATER)));
    await reload(row({ id: idOf(0) }));
    expect(settledText()).toBeUndefined();
    await act(async () => answer({ items: [row({ id: idOf(0) })] }));
    expect(await outcome).toBe('done');
    expect(settledText()).toBeUndefined();
  });

  it('but it counts once the schedule has ended with no answer', async () => {
    await open();
    let fail!: (e: Error) => void;
    apiMock.schedule.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    let outcome!: Promise<string>;
    await act(async () => void (outcome = actions().schedule('r1', 'ถึงบ้านแล้ว', LATER)));
    const id = idOf(0);
    await reload(row({ id }));
    apiMock.scheduled.mockRejectedValueOnce(offline());
    await act(async () => fail(offline()));
    expect(await outcome).toBe('unknown');
    await letGo(id);
  });

  it('nothing is signalled when the schedule got its own answer', async () => {
    await open();
    apiMock.schedule.mockResolvedValueOnce({ items: [row()] });
    expect(await schedule()).toBe('done');
    apiMock.schedule.mockRejectedValueOnce(new ApiError(409, 'sent'));
    expect(await schedule()).toBe('sent');
    apiMock.schedule.mockRejectedValueOnce(offline());
    apiMock.scheduled.mockImplementationOnce(async () => ({ items: [row({ id: idOf(2) })] }));
    expect(await schedule()).toBe('done');
    await reload(row({ id: idOf(2) }));
    expect(settledText()).toBeUndefined();
  });

  it('an older list that comes after a newer one changes nothing', async () => {
    await open();
    const id = await scheduleUnknown();
    let old!: (v: { items: ScheduledMessage[] }) => void;
    apiMock.scheduled.mockReturnValueOnce(new Promise((r) => (old = r)));
    await receive({ t: 'scheduled.changed', roomId: 'r1' });
    // A command's answer is a newer list.
    expect(await run(() => actions().cancelScheduled('r1', 's9'))).toBe('done');
    await act(async () => old({ items: [row({ id })] }));
    expect(settledText()).toBeUndefined();
    await sendText('ถึงบ้านแล้ว');
    expect(sends()[0]!.id).toBe(id);
  });

  it.each(['ackSettledSchedule', 'a new schedule', 'a send'])('the signal is cleared by %s', async (by) => {
    await open();
    const id = await scheduleUnknown();
    await reload(row({ id }));
    expect(settledText()).toBeDefined();
    if (by === 'ackSettledSchedule') await act(async () => actions().ackSettledSchedule('r1'));
    else if (by === 'a send') await sendText('คำอื่น');
    else await schedule('คำอื่น');
    expect(settledText()).toBeUndefined();
  });
});

describe('taking a schedule back', () => {
  /** A schedule of unknown fate, then other words sent, with a cancel that gets no answer. */
  async function leftOver(): Promise<string> {
    await open();
    const id = await scheduleUnknown();
    apiMock.cancelScheduled.mockRejectedValueOnce(offline());
    await sendText('คำอื่น');
    expect(cancelled()).toEqual([id]);
    return id;
  }

  it('is tried again while a loaded list still has the row', async () => {
    const id = await leftOver();
    apiMock.cancelScheduled.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
    await reload(row({ id }));
    expect(cancelled()).toEqual([id, id]);
    // The leftover row shows meanwhile, and nothing is told.
    expect(waiting()).toEqual([row({ id })]);
    expect(toasts()).toEqual([]);
    await reload();
    await reload(row({ id }));
    expect(cancelled()).toEqual([id, id]);
  });

  it('ends with a definite answer', async () => {
    const id = await leftOver();
    apiMock.cancelScheduled.mockRejectedValueOnce(new ApiError(404, 'not_found'));
    await reload(row({ id }));
    await reload(row({ id }));
    expect(cancelled()).toEqual([id, id]);
  });

  it('a list asked for before the send does not end it', async () => {
    await open();
    const id = await scheduleUnknown();
    let answer!: (v: { items: ScheduledMessage[] }) => void;
    apiMock.scheduled.mockReturnValueOnce(new Promise((r) => (answer = r)));
    await receive({ t: 'scheduled.changed', roomId: 'r1' });
    apiMock.cancelScheduled.mockRejectedValueOnce(offline());
    await sendText('คำอื่น');
    await act(async () => answer({ items: [] }));
    await reload(row({ id }));
    expect(cancelled()).toEqual([id, id]);
  });

  it('goes on after a reconnect for a room that is no longer on screen', async () => {
    await openRoom(held([msg(1)]), { summaries: [summary('r1', 1), summary('r2', 1)], states: { r2: held([msg(1, {}, 'r2')]) } });
    const id = await scheduleUnknown();
    apiMock.cancelScheduled.mockRejectedValueOnce(offline());
    await sendText('คำอื่น');
    await act(async () => nav.back());
    await settle();
    await act(async () => nav.push({ name: 'room', roomId: 'r2' }));
    await settle();
    await drop();
    await settle(5_000);
    apiMock.scheduled.mockImplementation(async (roomId) => ({ items: roomId === 'r1' ? [row({ id })] : [] }));
    await connect();
    await settle();
    expect(cancelled()).toEqual([id, id]);
  });

  it('is tried again when a command reads the list and finds the row', async () => {
    const id = await leftOver();
    apiMock.cancelScheduled.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
    apiMock.scheduled.mockResolvedValueOnce({ items: [row({ id }), row({ id: 's9' })] });
    expect(await run(() => actions().cancelScheduled('r1', 's9'))).toBe('unavailable');
    await settle(100);
    expect(cancelled()).toEqual([id, 's9', id]);
  });

  it.each([
    ['reschedule', () => actions().reschedule('r1', idOf(0), { sendAt: LATER + 60_000 })],
    ['sendScheduled', () => actions().sendScheduled('r1', idOf(0))],
  ] as const)('stops once its sender acts on the row: %s', async (name, act_) => {
    const id = await leftOver();
    // A list asked for before the command, and one asked for while it is on its way.
    let early!: (v: { items: ScheduledMessage[] }) => void;
    apiMock.scheduled.mockReturnValueOnce(new Promise((r) => (early = r)));
    await receive({ t: 'scheduled.changed', roomId: 'r1' });
    let answer!: (v: { items: ScheduledMessage[] }) => void;
    apiMock[name].mockReturnValueOnce(new Promise((r) => (answer = r)));
    let outcome!: Promise<string>;
    await act(async () => void (outcome = act_()));
    await act(async () => early({ items: [row({ id })] }));
    await reload(row({ id }));
    await act(async () => answer({ items: [row({ id })] }));
    expect(await outcome).toBe('done');
    await reload(row({ id }));
    expect(cancelled()).toEqual([id]);
  });

  it('stops at sign-out', async () => {
    await open();
    const id = await scheduleUnknown();
    apiMock.cancelScheduled.mockRejectedValueOnce(offline());
    await sendText('คำอื่น');
    let answer!: (v: { items: ScheduledMessage[] }) => void;
    apiMock.scheduled.mockReturnValueOnce(new Promise((r) => (answer = r)));
    await receive({ t: 'scheduled.changed', roomId: 'r1' });
    await leave();
    await act(async () => answer({ items: [row({ id })] }));
    expect(cancelled()).toEqual([id]);
  });
});

it('emptying the field lets go of the id', async () => {
  await open();
  const id = await scheduleUnknown();
  await act(async () => actions().dropHeldId('r1'));
  await schedule();
  expect(idOf(1)).not.toBe(id);
});

describe('a command on a waiting message', () => {
  const commands = {
    reschedule: () => actions().reschedule('r1', 's1', { sendAt: LATER + 60_000 }),
    cancelScheduled: () => actions().cancelScheduled('r1', 's1'),
    sendScheduled: () => actions().sendScheduled('r1', 's1'),
  };
  const all = Object.keys(commands) as (keyof typeof commands)[];

  it.each(all)('%s: done, with the list the server answers', async (name) => {
    await openWith(row());
    expect(await run(commands[name])).toBe('done');
    expect(apiMock[name]).toHaveBeenCalledTimes(1);
    expect(waiting()).toEqual([]);
  });

  it.each(all)('%s: 404 is told apart by asking for the text', async (name) => {
    await openWith(row());
    apiMock[name].mockRejectedValue(new ApiError(404, 'not_found'));
    apiMock.scheduled.mockResolvedValue({ items: [] });
    apiMock.sentTexts.mockResolvedValueOnce([msg(2, { id: 's1', senderId: 'me' })]);
    expect(await run(commands[name])).toBe(name === 'sendScheduled' ? 'done' : 'sent');
    expect(apiMock.sentTexts).toHaveBeenCalledWith('r1', ['s1']);
    expect(await run(commands[name])).toBe('gone');
    expect(waiting()).toEqual([]);
    apiMock.sentTexts.mockRejectedValueOnce(offline());
    expect(await run(commands[name])).toBe('unknown');
  });

  it.each(all)('%s: 503 with the row still as it was is unavailable', async (name) => {
    await openWith(row());
    apiMock[name].mockRejectedValue(new ApiError(503, 'unavailable'));
    expect(await run(commands[name])).toBe('unavailable');
    apiMock.scheduled.mockRejectedValueOnce(offline());
    expect(await run(commands[name])).toBe('unknown');
    expect(apiMock[name]).toHaveBeenCalledTimes(2);
    expect(toasts()).toEqual([]);
  });

  it.each(all)('%s: a refusal is failed', async (name) => {
    await openWith(row());
    apiMock[name].mockRejectedValue(new ApiError(403, 'not_allowed'));
    const rooms = apiMock.rooms.mock.calls.length;
    expect(await run(commands[name])).toBe('failed');
    expect(apiMock.rooms.mock.calls.length).toBe(rooms + 1);
  });

  it('reschedule: the row with the wanted values is done', async () => {
    await openWith(row());
    apiMock.reschedule.mockRejectedValue(offline());
    apiMock.scheduled.mockResolvedValueOnce({ items: [row({ text: 'คำใหม่' })] });
    expect(await run(() => actions().reschedule('r1', 's1', { text: ' คำใหม่ ' }))).toBe('done');
    expect(apiMock.reschedule).toHaveBeenCalledWith('r1', 's1', { text: 'คำใหม่' });
  });

  it.each([
    ['cancelScheduled', 'done', 'sent'],
    ['sendScheduled', 'gone', 'done'],
    ['reschedule', 'gone', 'sent'],
  ] as const)('%s: no answer and the row gone', async (name, notSent, sent) => {
    await openWith(row());
    apiMock[name].mockRejectedValue(offline());
    apiMock.scheduled.mockResolvedValue({ items: [] });
    expect(await run(commands[name])).toBe(notSent);
    apiMock.sentTexts.mockResolvedValueOnce([msg(2, { id: 's1', senderId: 'me' })]);
    expect(await run(commands[name])).toBe(sent);
    apiMock.sentTexts.mockRejectedValueOnce(offline());
    expect(await run(commands[name])).toBe('unknown');
  });
});

it('a device clock ten minutes off', async () => {
  resetClock();
  const server = Date.now() + 600_000;
  noteServerTime(server, Date.now(), Date.now());
  const at = quickTimes(serverNow())[0]!.at;
  expect(Math.abs(at - (server + 3_600_000))).toBeLessThan(1_000);
  resetClock();
});

it('signed out while waiting: nothing is written or told', async () => {
  await open();
  let fail!: (e: Error) => void;
  apiMock.schedule.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
  let outcome!: Promise<string>;
  await act(async () => void (outcome = actions().schedule('r1', 'ถึงบ้านแล้ว', LATER)));
  const asked = apiMock.scheduled.mock.calls.length;
  await leave();
  await act(async () => fail(offline()));
  expect(await outcome).toBe('unknown');
  expect(apiMock.scheduled).toHaveBeenCalledTimes(asked);
  expect(toasts()).toEqual([]);
});
