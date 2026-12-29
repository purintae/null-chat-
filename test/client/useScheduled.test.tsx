import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMock, connect, drop, event, FakeWS, held, leave, msg, nav, openRoom, receive, settle, summary, toasts } from './roomHarness';
import { ApiError } from '@/client/api';
import { noteServerTime, resetClock, serverNow } from '@/client/clock';
import type { PreparedFile } from '@/client/files/resize';
import { quickTimes } from '@/client/lib/schedule';
import type { RoomActions, RoomsData } from '@/client/rooms';
import type { ClientMsg, ScheduledMessage } from '@/shared/protocol';

/** The room's commands and data as the shell has them: no screen calls these yet. */
const probe = vi.hoisted(() => ({ actions: null as unknown, data: null as unknown }));
vi.mock('@/client/rooms', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/client/rooms')>();
  return {
    ...real,
    useRoomActions: () => (probe.actions = real.useRoomActions()) as RoomActions,
    useRoomsData: () => (probe.data = real.useRoomsData()) as RoomsData,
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
  await act(async () => answer({ items: [row()] }));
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

describe('a normal send after an unknown answer', () => {
  it('the same words: that id, and the schedule is taken back', async () => {
    await open();
    const id = await scheduleUnknown();
    await sendText('  ถึงบ้านแล้ว ');
    expect(sends().map((f) => f.id)).toEqual([id]);
    expect(cancelled()).toEqual([id]);
    expect(toasts()).toEqual([]);
    // Chat frames go one at a time: the next waits for this one's ack.
    await receive({ t: 'ack', id, seq: 2, createdAt: 2 });
    await sendText('ถึงบ้านแล้ว');
    expect(sends()[1]!.id).not.toBe(id);
    expect(cancelled()).toEqual([id]);
  });

  it('changed words: a new id, and the scheduled one is cancelled', async () => {
    await open();
    const id = await scheduleUnknown();
    await sendText('ถึงบ้านแล้วนะ');
    expect(sends()).toHaveLength(1);
    expect(sends()[0]!.id).not.toBe(id);
    expect(cancelled()).toEqual([id]);
  });

  it('words that were changed between the tries: a new id, as either may be the one that waits', async () => {
    await open();
    const id = await scheduleUnknown();
    apiMock.schedule.mockRejectedValueOnce(offline());
    apiMock.scheduled.mockRejectedValueOnce(offline());
    expect(await schedule('คำใหม่')).toBe('unknown');
    expect(idOf(1)).toBe(id);
    await sendText('คำใหม่');
    expect(sends()[0]!.id).not.toBe(id);
    expect(cancelled()).toEqual([id]);
  });

  it('files, even with the same words as caption: new ids, and the scheduled one is cancelled', async () => {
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

describe('pressing again after the scheduled copy has gone out', () => {
  /** A schedule of unknown fate whose message then arrives. */
  async function goneOut(): Promise<string> {
    await open();
    const id = await scheduleUnknown();
    await event({ cursor: 2, kind: 'message.created', message: msg(2, { id, senderId: 'me', text: 'ถึงบ้านแล้ว' }) });
    return id;
  }
  const bubbles = () => document.querySelectorAll('[data-msg-id]').length;

  it('send: the same id, so there is no second message', async () => {
    const id = await goneOut();
    const before = bubbles();
    await sendText('ถึงบ้านแล้ว');
    expect(sends().map((f) => f.id)).toEqual([id]);
    expect(bubbles()).toBe(before);
    expect(cancelled()).toEqual([]);
    expect(waiting()).toEqual([]);
  });

  it('schedule: the same id, and the server says that it was sent', async () => {
    const id = await goneOut();
    apiMock.schedule.mockRejectedValueOnce(new ApiError(409, 'sent'));
    expect(await schedule()).toBe('sent');
    expect(idOf(1)).toBe(id);
    expect(waiting()).toEqual([]);
    await schedule();
    expect(idOf(2)).not.toBe(id);
  });

  it('other words are another message', async () => {
    const id = await goneOut();
    await sendText('คำอื่น');
    expect(sends()[0]!.id).not.toBe(id);
    expect(cancelled()).toEqual([]);
  });

  it('one that was unsent since does not count: the new send would not show', async () => {
    const id = await goneOut();
    await event({ cursor: 3, kind: 'message.deleted', id, deletedAt: 3 });
    await sendText('ถึงบ้านแล้ว');
    expect(sends()[0]!.id).not.toBe(id);
  });
});

describe('a scheduled message its sender has seen waiting', () => {
  /** A schedule of unknown fate, then the list shows it, as after a reconnect. */
  async function seen(over: Partial<ScheduledMessage> = {}): Promise<string> {
    await open();
    const id = await scheduleUnknown();
    await reload(row({ id, ...over }));
    return id;
  }

  it('is left alone by a send of other words', async () => {
    const id = await seen();
    await sendText('คำอื่น');
    expect(sends()).toHaveLength(1);
    expect(sends()[0]!.id).not.toBe(id);
    expect(cancelled()).toEqual([]);
    expect(waiting()).toEqual([row({ id })]);
    // The id was let go: what is scheduled next is another message.
    await schedule('คำอื่น');
    expect(idOf(1)).not.toBe(id);
  });

  it('is left alone by files, with the same words or not', async () => {
    const id = await seen();
    await act(async () => void actions().sendFiles('r1', [file], 'ถึงบ้านแล้ว'));
    await settle(100);
    expect(sends().map((f) => f.id)).not.toContain(id);
    expect(cancelled()).toEqual([]);
    expect(waiting()).toEqual([row({ id })]);
  });

  it('is taken back by a send of the very same words, under its id', async () => {
    const id = await seen();
    await sendText('ถึงบ้านแล้ว');
    expect(sends().map((f) => f.id)).toEqual([id]);
    expect(cancelled()).toEqual([id]);
  });

  it('a row with another time is not the one that was asked for', async () => {
    const id = await seen({ sendAt: LATER + 60_000 });
    await sendText('คำอื่น');
    expect(cancelled()).toEqual([id]);
  });

  it('is not replaced by scheduling other words', async () => {
    const id = await seen();
    apiMock.schedule.mockRejectedValueOnce(offline());
    apiMock.scheduled.mockRejectedValueOnce(offline());
    expect(await schedule('คำใหม่', LATER + 60_000)).toBe('unknown');
    expect(idOf(1)).not.toBe(id);
    expect(waiting()).toEqual([row({ id })]);
  });

  it('the same words for another time still replace it, under its id', async () => {
    const id = await seen();
    await schedule('ถึงบ้านแล้ว', LATER + 60_000);
    expect(idOf(1)).toBe(id);
  });

  it.each(['reschedule here', 'an edit from another device'])('is let go once it shows other words: %s', async (by) => {
    const id = await seen();
    const edited = row({ id, text: 'แก้แล้ว' });
    if (by === 'reschedule here') {
      apiMock.reschedule.mockResolvedValueOnce({ items: [edited] });
      expect(await run(() => actions().reschedule('r1', id, { text: 'แก้แล้ว' }))).toBe('done');
    } else await reload(edited);
    // The field still has the old words.
    await sendText('ถึงบ้านแล้ว');
    expect(sends()).toHaveLength(1);
    expect(sends()[0]!.id).not.toBe(id);
    expect(cancelled()).toEqual([]);
    expect(waiting()).toEqual([edited]);
  });

  it('a change of time alone keeps the id, so the same words still make one message', async () => {
    const id = await seen();
    apiMock.reschedule.mockResolvedValueOnce({ items: [row({ id, sendAt: LATER + 60_000 })] });
    await run(() => actions().reschedule('r1', id, { sendAt: LATER + 60_000 }));
    await sendText('ถึงบ้านแล้ว');
    expect(sends().map((f) => f.id)).toEqual([id]);
    expect(cancelled()).toEqual([id]);
  });

  it('stays seen when the same words are tried again at another time', async () => {
    const id = await seen();
    apiMock.schedule.mockRejectedValueOnce(offline());
    apiMock.scheduled.mockRejectedValueOnce(offline());
    expect(await schedule('ถึงบ้านแล้ว', LATER + 60_000)).toBe('unknown');
    await sendText('คำอื่น');
    expect(cancelled()).toEqual([]);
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
