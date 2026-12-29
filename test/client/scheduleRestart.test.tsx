import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMock, byRole, choose, click, event, FakeWS, held, leave, ME, mint, msg, nav, openRoom, receive, settle, summary } from './roomHarness';
import { ApiError } from '@/client/api';
import { resetClock } from '@/client/clock';
import { enterAccount, type LocalAccount } from '@/client/local/account';
import type { StoredDraft } from '@/client/local/db';
import type { ClientMsg, Message, ScheduledMessage } from '@/shared/protocol';

/**
 * The app ends while nobody knows whether a schedule got through, and starts again on the same device. The friend
 * gets one message, and nothing that waits is taken away without its sender's doing.
 */

await import('@/client/components/room/ScheduleSheet');

const WORDS = 'ถึงบ้านแล้วบอกด้วย';
const OTHER = 'ถึงบ้านแล้วโทรมานะ';
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const offline = () => new TypeError('offline');

/** The writer's hub and the room: what waits, and what the friend got. `net`: what becomes of a request. */
const server = { waiting: [] as ScheduledMessage[], room: new Map<string, string>(), net: {} as Partial<Record<'put' | 'list' | 'cancel', 'lost' | 'never'>> };
/** Runs a request as the network lets it: `lost`, it is done and its answer never comes; `never`, it does not leave. */
async function over<T>(call: 'put' | 'list' | 'cancel', run: () => T): Promise<T> {
  if (server.net[call] === 'never') throw offline();
  const out = run();
  if (server.net[call] === 'lost') throw offline();
  return out;
}
const items = () => ({ items: server.waiting });
/** The time of what waits has come. */
const goesOut = () => {
  for (const m of server.waiting) if (!server.room.has(m.id)) server.room.set(m.id, m.text);
  server.waiting = [];
};
/** What the friend has once everything has gone out. */
const friendGets = () => {
  for (const f of sends()) if (!server.room.has(f.id)) server.room.set(f.id, f.text ?? '');
  goesOut();
  return [...server.room.values()];
};

type SendFrame = Extract<ClientMsg, { t: 'send' }>;
const sends = () =>
  FakeWS.all
    .flatMap((ws) => ws.sent)
    .filter((s) => s !== 'ping')
    .map((s) => JSON.parse(s) as SendFrame)
    .filter((f) => f.t === 'send');
const cancelled = () => apiMock.cancelScheduled.mock.calls.map(([, id]) => id);
const putId = (call = 0) => apiMock.schedule.mock.calls[call]![1];
const field = () => document.querySelector<HTMLTextAreaElement>('#composer')!;
const bar = () => document.querySelector('[data-scheduled-bar]')?.textContent ?? null;

/** IndexedDB runs on real ticks, which the fake clock does not hold up. */
const nextTick = (globalThis as unknown as { setImmediate(fn: () => void): void }).setImmediate;
const ticks = async (n = 60) => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => nextTick(r));
};
const idle = async (ms = 700) => {
  await act(async () => void (await ticks()));
  await settle(ms);
  await act(async () => void (await ticks()));
};

let local: LocalAccount;
/** The app starts on this device: `messages` are what it holds of the room, the drafts what it finds. */
async function start(opts: Parameters<typeof openRoom>[1] & { messages?: Message[] } = {}) {
  FakeWS.all = [];
  local = await enterAccount(ME);
  await openRoom(held(opts.messages ?? [msg(1)]), { ...opts, local });
  await idle();
}
/** The system ends it: what was not written by now never is, and no request of it gets an answer. */
async function endApp() {
  local.db!.close();
  await leave();
  local.close();
}
const stored = async (roomId = 'r1'): Promise<StoredDraft | undefined> => {
  await ticks();
  return local.db!.run('test', (d) => d.get('drafts', roomId));
};

const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
async function type(text: string) {
  await act(async () => {
    setValue.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await idle();
}
async function press(name: string) {
  await click(byRole('button', name)[0]!);
  await idle();
}
/** Chooses tonight for what is in the field; the answer, if any, is in when this ends. */
async function schedule() {
  await act(async () => void byRole('button', 'ส่ง')[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await settle(300);
  await choose('ตั้งเวลาส่ง…');
  await click([...byRole('dialog')[0]!.querySelectorAll('li button')].find((el) => el.textContent!.startsWith('คืนนี้'))!);
  await idle();
}
/** The words scheduled, nobody knows how that went, and the app ends. `put`: what became of the request. */
async function endedUnknown(put: 'lost' | 'never') {
  await start();
  await type(WORDS);
  server.net = { put, list: 'never', cancel: 'never' };
  await schedule();
  expect(field().value).toBe(WORDS);
  await endApp();
}
/** The message goes out while the app is closed. */
const sentCopy = (id: string): Message => msg(2, { id, senderId: 'me', text: WORDS });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  server.waiting = [];
  server.room = new Map();
  server.net = {};
  apiMock.sentTexts.mockReset().mockResolvedValue([]);
  apiMock.scheduled.mockImplementation(() => over('list', items));
  apiMock.schedule.mockImplementation((roomId, id, { text, sendAt }) =>
    over('put', () => {
      if (server.room.has(id)) throw new ApiError(409, 'sent');
      server.waiting = [...server.waiting.filter((m) => m.id !== id), { id, roomId, text, replyToId: null, sendAt, createdAt: 1, state: 'waiting' }];
      return items();
    }),
  );
  apiMock.cancelScheduled.mockImplementation((_, id) =>
    over('cancel', () => {
      if (!server.waiting.some((m) => m.id === id)) throw new ApiError(404, 'not_found');
      server.waiting = server.waiting.filter((m) => m.id !== id);
      return items();
    }),
  );
  resetClock();
  const now = vi.spyOn(Date, 'now').mockReturnValue(at(29, 11, 40));
  return async () => {
    local.close();
    now.mockRestore();
  };
});

it('the id and its words are on the device before the request leaves', async () => {
  await start();
  await type(WORDS);
  let found: StoredDraft | undefined;
  apiMock.schedule.mockImplementationOnce(async () => {
    found = await stored();
    throw offline();
  });
  server.net = { list: 'never' };
  await schedule();
  expect(found).toEqual({ text: WORDS, held: { id: putId(), text: WORDS } });
});

describe('started again while nobody knows', () => {
  it('the row waits: the field is emptied, and there is one message', async () => {
    await endedUnknown('lost');
    server.net = {};
    await start();
    expect(field().value).toBe('');
    expect(bar()).toContain('รอส่ง 1 ข้อความ');
    expect(await stored()).toBeUndefined();
    expect(cancelled()).toEqual([]);
    expect(friendGets()).toEqual([WORDS]);
  });

  it.each(['events', 'history'])('it went out meanwhile (%s): the field is emptied, and there is one message', async (how) => {
    await endedUnknown('lost');
    const sent = sentCopy(putId());
    goesOut();
    server.net = {};
    if (how === 'history') await start({ messages: [msg(1), sent] });
    else {
      await start();
      expect(field().value).toBe(WORDS);
      await event({ cursor: 2, kind: 'message.created', message: sent });
      await idle();
    }
    expect(field().value).toBe('');
    expect(await stored()).toBeUndefined();
    expect(friendGets()).toEqual([WORDS]);
  });

  it.each(['lost', 'never'] as const)('the same words sent before any list is in (the request was %s): that id, one message', async (put) => {
    await endedUnknown(put);
    server.net = { list: 'never' };
    await start();
    expect(field().value).toBe(WORDS);
    await press('ส่ง');
    expect(sends().map((f) => f.id)).toEqual([putId()]);
    expect(cancelled()).toEqual([putId()]);
    expect(await stored()).toBeUndefined();
    expect(friendGets()).toEqual([WORDS]);
  });

  it('never stored, and the list says so: sent under that id, one message', async () => {
    await endedUnknown('never');
    server.net = {};
    await start();
    expect(field().value).toBe(WORDS);
    await press('ส่ง');
    expect(sends().map((f) => f.id)).toEqual([putId()]);
    expect(friendGets()).toEqual([WORDS]);
  });

  it.each([
    ['before', 'lost'],
    ['before', 'never'],
    ['after', 'lost'],
    ['after', 'never'],
  ] as const)('the words changed %s it ended (the request was %s): the new ones under a new id, the old id taken back', async (when, put) => {
    await start();
    await type(WORDS);
    server.net = { put, list: 'never', cancel: 'never' };
    await schedule();
    await press('ปิด');
    if (when === 'before') await type(OTHER);
    await endApp();
    server.net = { list: 'never' };
    await start();
    if (when === 'after') await type(OTHER);
    expect(field().value).toBe(OTHER);
    await press('ส่ง');
    expect(sends()).toHaveLength(1);
    expect(sends()[0]).toMatchObject({ text: OTHER });
    expect(sends()[0]!.id).not.toBe(putId());
    expect(cancelled()).toEqual([putId()]);
    expect(await stored()).toBeUndefined();
    expect(friendGets()).toEqual([OTHER]);
  });

  it('the words changed, and then the list shows the old ones waiting: both stay, as without a restart', async () => {
    await start();
    await type(WORDS);
    server.net = { put: 'lost', list: 'never' };
    await schedule();
    await press('ปิด');
    await type(OTHER);
    await endApp();
    server.net = {};
    await start();
    expect(field().value).toBe(OTHER);
    expect(await stored()).toBe(OTHER);
    expect(bar()).toContain('รอส่ง 1 ข้อความ');
    await press('ส่ง');
    expect(cancelled()).toEqual([]);
    expect(friendGets()).toEqual([OTHER, WORDS]);
  });

  it.each(['lost', 'never'] as const)('scheduled again (the request was %s): that id, one message', async (put) => {
    await endedUnknown(put);
    server.net = { list: 'never' };
    await start();
    await schedule();
    expect(putId(1)).toBe(putId(0));
    expect(field().value).toBe('');
    expect(await stored()).toBeUndefined();
    expect(friendGets()).toEqual([WORDS]);
  });

  it('scheduled again after it went out: the room has it, and there is one message', async () => {
    await endedUnknown('lost');
    goesOut();
    server.net = { list: 'never' };
    await start();
    await schedule();
    expect(putId(1)).toBe(putId(0));
    expect(field().value).toBe('');
    expect(await stored()).toBeUndefined();
    expect(friendGets()).toEqual([WORDS]);
  });

  it('other words scheduled: a new id, and the old one is taken back', async () => {
    await endedUnknown('lost');
    server.net = { list: 'never' };
    await start();
    await type(OTHER);
    await schedule();
    expect(putId(1)).not.toBe(putId(0));
    expect(cancelled()).toEqual([putId(0)]);
    expect(await stored()).toBeUndefined();
    expect(friendGets()).toEqual([OTHER]);
  });

  it('a file sent, with the same words: a new id, and the old one is taken back', async () => {
    await endedUnknown('lost');
    server.net = { list: 'never' };
    await start();
    const input = [...document.querySelectorAll<HTMLInputElement>('form input[type="file"]')][1]!;
    await act(async () => {
      Object.defineProperty(input, 'files', { value: [new File(['a'], 'a.pdf', { type: 'application/pdf' })], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await idle();
    await press('ส่ง');
    expect(field().value).toBe('');
    expect(cancelled()).toEqual([putId()]);
    expect(sends().map((f) => f.id)).not.toContain(putId());
    expect(server.waiting).toEqual([]);
    expect(await stored()).toBeUndefined();
  });

  it('the field emptied: the id is let go, also when the app ends at once', async () => {
    await endedUnknown('lost');
    server.net = { list: 'never' };
    await start();
    await act(async () => {
      setValue.call(field(), '');
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle(0);
    await endApp();
    await start();
    expect(field().value).toBe('');
    expect(await stored()).toBeUndefined();
    await type(WORDS);
    await press('ส่ง');
    expect(sends()[0]!.id).not.toBe(putId());
    // What waits is left alone: its sender emptied the field, no more.
    expect(cancelled()).toEqual([]);
  });

  it('ended again and again: it is still known', async () => {
    await endedUnknown('lost');
    server.net = { list: 'never' };
    for (let i = 0; i < 2; i++) {
      await start();
      await endApp();
    }
    server.net = {};
    await start();
    expect(field().value).toBe('');
    expect(friendGets()).toEqual([WORDS]);
  });
});

const twoRooms = {
  width: 1060,
  summaries: [summary('r1', 1), summary('r2', 1, { peer: { ...mint, userId: 'u3', profileName: 'Bo', roomId: 'r2' } })],
  states: { r2: held([msg(1, {}, 'r2')]) },
};

describe('the app ends in the middle of a step', () => {
  it('stored by the server, the answer still on its way', async () => {
    await start();
    await type(WORDS);
    apiMock.schedule.mockImplementationOnce((roomId, id, { text, sendAt }) => {
      server.waiting = [{ id, roomId, text, replyToId: null, sendAt, createdAt: 1, state: 'waiting' }];
      return new Promise(() => {});
    });
    await schedule();
    await endApp();
    await start();
    expect(field().value).toBe('');
    expect(await stored()).toBeUndefined();
    expect(friendGets()).toEqual([WORDS]);
  });

  /** What is on the device after each write of the draft from now on. */
  function writes() {
    const seen: (StoredDraft | undefined)[] = [];
    const real = local.db!.run.bind(local.db!);
    vi.spyOn(local.db!, 'run').mockImplementation(async (op, fn) => {
      const out = await real(op, fn);
      if (op === 'drafts.write') seen.push(await real('test', (d) => d.get('drafts', 'r1')));
      return out;
    });
    return seen;
  }

  // Never the words without the id: a start from there would send them once more.
  it('the answer is in: the words and the id go from the device in one write', async () => {
    await start();
    await type(WORDS);
    const seen = writes();
    await schedule();
    expect(seen).toEqual([{ text: WORDS, held: { id: putId(), text: WORDS } }, undefined]);
  });

  it('a list settles it: the words and the id go from the device in one write', async () => {
    await start();
    await type(WORDS);
    server.net = { put: 'lost', list: 'never' };
    await schedule();
    const seen = writes();
    server.net = {};
    await receive({ t: 'scheduled.changed', roomId: 'r1' });
    await idle();
    expect(field().value).toBe('');
    expect(seen).toEqual([undefined]);
  });

  it('settled while another room was open, and the field not emptied yet', async () => {
    await start(twoRooms);
    await type(WORDS);
    server.net = { put: 'lost', list: 'never' };
    await schedule();
    await press('ปิด');
    await act(async () => nav.push({ name: 'room', roomId: 'r2' }));
    await idle();
    apiMock.scheduled.mockImplementation(async (roomId) => (roomId === 'r1' ? items() : { items: [] }));
    await receive({ t: 'scheduled.changed', roomId: 'r1' });
    await idle();
    // Whatever writes the draft meanwhile: the field still has the words, so the id stays with them.
    await act(async () => void (await local.drafts.save('r1')));
    expect(await stored()).toEqual({ text: WORDS, held: { id: putId(), text: WORDS } });
    await endApp();
    await start();
    expect(field().value).toBe('');
    expect(await stored()).toBeUndefined();
    expect(friendGets()).toEqual([WORDS]);
  });

  it('the same words sent, and the cancel does not get through: one message all the same', async () => {
    await endedUnknown('lost');
    server.net = { list: 'never', cancel: 'never' };
    await start();
    await press('ส่ง');
    server.room.set(putId(), WORDS);
    expect(await stored()).toBeUndefined();
    await endApp();
    server.net = {};
    await start();
    expect(field().value).toBe('');
    expect(friendGets()).toEqual([WORDS]);
  });

  it('other words sent, and the cancel does not get through: the old ones are there to see, and nothing goes unasked', async () => {
    await endedUnknown('lost');
    server.net = { list: 'never', cancel: 'never' };
    await start();
    await type(OTHER);
    await press('ส่ง');
    expect(await stored()).toBeUndefined();
    await endApp();
    server.net = {};
    apiMock.cancelScheduled.mockClear();
    await start();
    // Their sender can have changed them on another device by now: a message lost is worse than one too many.
    expect(cancelled()).toEqual([]);
    expect(bar()).toContain('รอส่ง 1 ข้อความ');
    expect(field().value).toBe('');
  });

  it('a send and what it gives up are one write', async () => {
    await endedUnknown('lost');
    server.net = { list: 'never', cancel: 'never' };
    await start();
    await type(OTHER);
    // Ended as soon as anything of the send is on the device.
    await act(async () => void byRole('button', 'ส่ง')[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })));
    await endApp();
    await start();
    expect(local.pendingTexts!.map((m) => m.text)).toEqual([OTHER]);
    // Nothing is held any more: what is sent next takes nothing back.
    expect(local.drafts.held).toEqual({});
  });
});

describe('nothing stays', () => {
  it.each([
    ['taken', null, undefined],
    ['refused', new ApiError(400, 'invalid'), WORDS],
    ['full', new ApiError(409, 'full'), WORDS],
    ['sent already', new ApiError(409, 'sent'), undefined],
  ])('after a definite answer (%s)', async (_, error, left) => {
    await start();
    await type(WORDS);
    if (error) apiMock.schedule.mockRejectedValueOnce(error);
    await schedule();
    expect(await stored()).toBe(left);
  });

  it('after sign-out, and a late answer brings nothing back', async () => {
    await start();
    await type(WORDS);
    let fail!: (e: Error) => void;
    apiMock.schedule.mockReturnValueOnce(new Promise((_, no) => (fail = no)));
    await schedule();
    expect(await stored()).toMatchObject({ held: { text: WORDS } });
    await act(async () => FakeWS.last.onclose?.({ code: 4001 }));
    await idle();
    expect((await indexedDB.databases()).map((d) => d.name)).toEqual([]);
    await act(async () => fail(offline()));
    await idle(5_000);
    expect((await indexedDB.databases()).map((d) => d.name)).toEqual([]);
  });

  it('signed out before the write is through: the request does not leave', async () => {
    await start();
    await type(WORDS);
    const real = local.db!.run.bind(local.db!);
    let written!: () => void;
    vi.spyOn(local.db!, 'run').mockImplementation(async (op, fn) => {
      if (op === 'drafts.write') await new Promise<void>((r) => (written = r));
      return real(op, fn);
    });
    await schedule();
    await leave();
    await act(async () => written());
    await idle();
    expect(apiMock.schedule).not.toHaveBeenCalled();
  });
});

it('other words sent before the write is through: the request for the old ones does not leave after its cancel', async () => {
  await start(twoRooms);
  await type(WORDS);
  const real = local.db!.run.bind(local.db!);
  let written: (() => void) | undefined;
  vi.spyOn(local.db!, 'run').mockImplementation(async (op, fn) => {
    if (op === 'drafts.write' && !written) await new Promise<void>((r) => (written = r));
    return real(op, fn);
  });
  await act(async () => void byRole('button', 'ส่ง')[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await settle(300);
  await choose('ตั้งเวลาส่ง…');
  // The sheet lets nobody do anything else: they leave the room and come back, all within the moment the write may take.
  await click([...byRole('dialog')[0]!.querySelectorAll('li button')].find((el) => el.textContent!.startsWith('คืนนี้'))!);
  for (const roomId of ['r2', 'r1']) {
    await act(async () => nav.push({ name: 'room', roomId }));
    await idle(100);
  }
  await act(async () => {
    setValue.call(field(), OTHER);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(byRole('button', 'ส่ง')[0]!);
  await idle(50);
  expect(sends().map((f) => f.text)).toEqual([OTHER]);
  await act(async () => written!());
  await idle(2_000);
  expect(apiMock.schedule).not.toHaveBeenCalled();
  expect(friendGets()).toEqual([OTHER]);
});

it('the device does not answer: the schedule goes out all the same, a moment later', async () => {
  await start();
  await type(WORDS);
  vi.spyOn(local.db!, 'run').mockImplementation(() => new Promise(() => {}));
  await schedule();
  await settle(1_000);
  await idle();
  expect(apiMock.schedule).toHaveBeenCalledTimes(1);
  expect(field().value).toBe('');
});
