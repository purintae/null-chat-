import { env, evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MESSAGE_MAX, SCHEDULE_LATE_MS, SCHEDULE_MAX_MS, SCHEDULED_MAX } from '../../src/shared/limits';
import type { ServerMsg } from '../../src/shared/protocol';
import type { ChatRoom, SendResult } from '../../src/worker/do/chatroom';
import { restoringKey, Schedule, type ScheduleInput } from '../../src/worker/do/schedule';
import type { UserHub } from '../../src/worker/do/userhub';
import { unfriend } from '../../src/worker/friends/service';
import { befriend } from './files-helpers';
import { openSocket, signup } from './helpers';
import { capture, decrypt, hubOf, newSub, subscribe } from './push-helpers';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const uuid = () => crypto.randomUUID();
const roomStub = (id: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(id));

/** Everything the worker logs, for every test: trouble is logged, and none of it may quote a message. */
let logged: string[] = [];
beforeEach(() => {
  logged = [];
  for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(' ')));
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});

type State = Awaited<ReturnType<ChatRoom['sendState']>>;
interface Reach {
  /** `real` makes the call that was asked for. */
  send?: (real: () => Promise<SendResult>, id: string) => Promise<SendResult>;
  state?: (real: () => Promise<State>, id: string) => Promise<State>;
}

/** Alice, who schedules, Bob, and their room. */
async function setup() {
  const alice = await signup('Alice');
  const bob = await signup('Bob');
  const roomId = await befriend(alice, bob);
  const hub = hubOf(alice);
  const me = alice.user.id;
  const input = (p: Partial<ScheduleInput> = {}): ScheduleInput => ({
    id: uuid(),
    roomId,
    peerId: bob.user.id,
    text: 'secret words',
    replyToId: null,
    sendAt: Date.now() + HOUR,
    ...p,
  });
  const put = (p: Partial<ScheduleInput> = {}) => hub.schedulePut(me, input(p));
  /** Schedules one that has to work, and gives its id. */
  const add = async (p: Partial<ScheduleInput> = {}) => {
    const i = input(p);
    const r = await hub.schedulePut(me, i);
    if (!r.ok) throw new Error(r.reason);
    return i.id;
  };
  const cancel = (id: string) => hub.scheduleCancel(me, roomId, id);
  const patch = (id: string, change: { text?: string; sendAt?: number }) => hub.schedulePatch(me, roomId, id, change);
  const sendNow = (id: string) => hub.scheduleSendNow(me, roomId, id);
  const rows = () =>
    runInDurableObject(hub, (_i, s) => s.storage.sql.exec('SELECT * FROM scheduled ORDER BY send_at, created_at, id').toArray());
  const row = async (id: string) => (await rows()).find((r) => r.id === id);
  const sql = (query: string, ...params: (string | number)[]) =>
    runInDurableObject(hub, (_i, s) => void s.storage.sql.exec(query, ...params));
  /** Moves a row's time to `ago` ms in the past, as if that long had gone by. */
  const overdue = (id: string, ago = 1000) => {
    const at = Date.now() - ago;
    return sql('UPDATE scheduled SET send_at = ?, next_at = ? WHERE id = ?', at, at, id);
  };
  const alarm = () => runInDurableObject(hub, (_i, s) => s.storage.getAlarm());
  const ring = () => runDurableObjectAlarm(hub);
  /** The alarm once more, whether or not one is set: Cloudflare may run it twice. */
  const again = () => runInDurableObject(hub, (inst: UserHub) => inst.alarm());
  const messages = () =>
    runInDurableObject(roomStub(roomId), (_i, s) =>
      s.storage.sql.exec('SELECT id, seq, text, reply_to_id, created_at FROM messages ORDER BY seq').toArray(),
    );
  /** Puts `over` between the hub and its rooms, and gives the ids it asks them about from here on. */
  let real: UserHub['schedule']['roomOf'] | undefined;
  const reach = async (over: Reach = {}) => {
    const calls = { send: [] as string[], state: [] as string[] };
    await runInDurableObject(hub, (inst: UserHub) => {
      const direct = (real ??= inst.schedule.roomOf);
      inst.schedule.roomOf = (r) => ({
        send: async (user, m) => {
          calls.send.push(m.id);
          const go = async () => direct(r).send(user, m);
          return over.send ? over.send(go, m.id) : go();
        },
        sendState: async (user, id) => {
          calls.state.push(id);
          const go = async () => direct(r).sendState(user, id);
          return over.state ? over.state(go, id) : go();
        },
      });
    });
    return calls;
  };
  return { alice, bob, roomId, hub, me, input, put, add, cancel, patch, sendNow, rows, row, sql, overdue, alarm, ring, again, messages, reach };
}

/** Something to wait at, until the test opens it. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  return { open, opened };
}
const lost = async (): Promise<never> => {
  throw new Error('Network connection lost.');
};
/** The room does what it is asked, and its answer is lost on the way back. */
const answerLost = async (real: () => Promise<unknown>): Promise<never> => {
  await real();
  return lost();
};

it('sendState answers for the asker only, and never throws at an outsider or an empty room', async () => {
  const t = await setup();
  const room = roomStub(t.roomId);
  const id = uuid();
  await room.send(t.me, { id, text: 'hi' });
  expect(await room.sendState(t.me, id)).toEqual({ canSend: true, sent: true });
  expect(await room.sendState(t.bob.user.id, id)).toEqual({ canSend: true, sent: false });
  expect(await room.sendState(t.me, uuid())).toEqual({ canSend: true, sent: false });
  expect(await room.sendState(uuid(), id)).toEqual({ canSend: false, sent: false });
  expect(await roomStub(uuid()).sendState(t.me, id)).toEqual({ canSend: false, sent: false });
  await room.unsend(t.me, id);
  await unfriend(env, t.me, t.bob.user.id);
  expect(await room.sendState(t.me, id)).toEqual({ canSend: false, sent: true });
});

it('the alarm is the earliest waiting time, and none when nothing waits', async () => {
  const t = await setup();
  const [one, two] = [Date.now() + HOUR, Date.now() + 2 * HOUR];
  const later = await t.add({ sendAt: two });
  expect(await t.alarm()).toBe(two);
  const sooner = await t.add({ sendAt: one });
  expect(await t.alarm()).toBe(one);
  expect(await t.hub.scheduleList(t.roomId)).toMatchObject([{ id: sooner }, { id: later }]);
  await t.cancel(sooner);
  expect(await t.alarm()).toBe(two);
  expect(await t.cancel(later)).toEqual({ ok: true, items: [] });
  expect(await t.alarm()).toBeNull();
});

it('at its time the message is in the room once, with its reply, and the row is gone', async () => {
  const t = await setup();
  const sub = await newSub();
  await subscribe(t.bob.cookie, sub);
  const pushes = await capture(t.bob);
  const parent = uuid();
  await roomStub(t.roomId).send(t.bob.user.id, { id: parent, text: 'parent' });
  const id = await t.add({ replyToId: parent });
  const mine = await openSocket(t.alice.cookie);
  const theirs = await openSocket(t.bob.cookie);
  await t.overdue(id, MINUTE);
  const before = Date.now();
  expect(await t.ring()).toBe(true);

  const stored = await t.messages();
  expect(stored).toMatchObject([{ id: parent }, { id, text: 'secret words', reply_to_id: parent }]);
  expect(stored[1]!.created_at).toBeGreaterThanOrEqual(before);
  expect(await t.rows()).toEqual([]);
  expect(await t.alarm()).toBeNull();
  await vi.waitFor(() => expect(pushes).toHaveLength(1));
  expect((await decrypt(pushes[0]!.body, sub)).notification.body).toBe('secret words');
  const seen: ServerMsg[] = [await mine.next(), await mine.next()];
  expect(seen).toContainEqual({ t: 'scheduled.changed', roomId: t.roomId });
  // Bob hears of the message, never of the schedule.
  expect((await theirs.next()).t).toBe('events');
  await expect(theirs.next()).rejects.toThrow('timed out');
  mine.ws.close();
  theirs.ws.close();
});

it('put refuses bad input', async () => {
  const t = await setup();
  const invalid = { ok: false, reason: 'invalid' };
  expect(await t.put({ sendAt: Date.now() - 1 })).toEqual(invalid);
  expect(await t.put({ sendAt: Date.now() + SCHEDULE_MAX_MS + 2 * MINUTE })).toEqual(invalid);
  expect(await t.put({ sendAt: Date.now() + HOUR + 0.5 })).toEqual(invalid);
  expect(await t.put({ text: ' \n ' })).toEqual(invalid);
  expect(await t.put({ text: 'x'.repeat(MESSAGE_MAX + 1) })).toEqual(invalid);
  expect(await t.put({ id: 'not-a-uuid' })).toEqual(invalid);
  expect(await t.rows()).toEqual([]);

  expect((await t.put({ sendAt: Date.now() + SCHEDULE_MAX_MS, text: 'x'.repeat(MESSAGE_MAX) })).ok).toBe(true);
  const last = [];
  for (let i = 1; i < SCHEDULED_MAX; i++) last.push(await t.add());
  expect(await t.put()).toEqual({ ok: false, reason: 'full' });
  // Replacing one of the twenty is not one more.
  expect((await t.put({ id: last[0]!, text: 'new' })).ok).toBe(true);
  await t.cancel(last[0]!);

  // One free place, two at once: the second is told.
  const both = await Promise.all([t.put(), t.put()]);
  expect(both.map((r) => (r.ok ? 'ok' : r.reason)).sort()).toEqual(['full', 'ok']);
  expect(await t.rows()).toHaveLength(SCHEDULED_MAX);

  await t.sql('DELETE FROM scheduled');
  await unfriend(env, t.me, t.bob.user.id);
  expect(await t.put()).toEqual({ ok: false, reason: 'not_allowed' });
  expect(await t.rows()).toEqual([]);
});

it('put again with the same id replaces text and time', async () => {
  const t = await setup();
  const id = await t.add({ text: 'first' });
  const { created_at } = (await t.row(id))!;
  await new Promise((r) => setTimeout(r, 5));
  const sendAt = Date.now() + 3 * HOUR;
  expect(await t.put({ id, text: 'second', sendAt })).toEqual({
    ok: true,
    items: [{ id, roomId: t.roomId, text: 'second', replyToId: null, sendAt, createdAt: created_at, state: 'waiting' }],
  });
  expect(await t.rows()).toHaveLength(1);
  expect(await t.alarm()).toBe(sendAt);
});

it('put with an id the room already has says sent', async () => {
  const t = await setup();
  const id = uuid();
  await roomStub(t.roomId).send(t.me, { id, text: 'hi' });
  expect(await t.put({ id })).toEqual({ ok: false, reason: 'sent' });
  expect(await t.rows()).toEqual([]);
});

it('put when the room can not be asked schedules nothing', async () => {
  const t = await setup();
  await t.reach({ state: lost });
  expect(await t.put()).toEqual({ ok: false, reason: 'unavailable' });
  expect(await t.rows()).toEqual([]);
});

it('an id waiting in one room is not found, and not taken, from another', async () => {
  const t = await setup();
  const carol = await signup('Carol');
  const other = await befriend(t.alice, carol);
  const id = await t.add();
  const before = await t.rows();
  const nothing = { ok: false, reason: 'not_found' };
  expect(await t.hub.scheduleCancel(t.me, other, id)).toEqual(nothing);
  expect(await t.hub.schedulePatch(t.me, other, id, { text: 'x' })).toEqual(nothing);
  expect(await t.hub.scheduleSendNow(t.me, other, id)).toEqual(nothing);
  expect(await t.put({ id, roomId: other })).toEqual({ ok: false, reason: 'invalid' });
  expect(await t.rows()).toEqual(before);
});

it('twenty overdue messages go out in order, each once', async () => {
  const t = await setup();
  const ids: string[] = [];
  for (let i = 0; i < SCHEDULED_MAX; i++) ids.push(await t.add({ text: `m${i}` }));
  // Two by two at the same time: the one scheduled first goes first.
  const start = Date.now() - 30 * MINUTE;
  for (const [i, id] of ids.entries()) {
    const at = start + Math.floor(i / 2) * 1000;
    await t.sql('UPDATE scheduled SET send_at = ?, next_at = ?, created_at = ? WHERE id = ?', at, at, i, id);
  }
  await t.ring();
  expect((await t.messages()).map((m) => m.id)).toEqual(ids);
  expect(await t.rows()).toEqual([]);
  await t.again();
  expect(await t.messages()).toHaveLength(SCHEDULED_MAX);
});

it('one that fails does not hold the others', async () => {
  const t = await setup();
  const [bad, good] = [await t.add(), await t.add()];
  await t.overdue(bad, 2000);
  await t.overdue(good, 1000);
  await t.reach({ send: (real, id) => (id === bad ? lost() : real()) });
  await t.ring();
  expect((await t.messages()).map((m) => m.id)).toEqual([good]);
  const [left, ...more] = await t.rows();
  expect(more).toEqual([]);
  expect(left).toMatchObject({ id: bad, state: 'unsure' });
  expect(left!.next_at).toBeGreaterThan(Date.now());
  expect(await t.alarm()).toBe(left!.next_at);
});

it('a full round of old trouble does not keep a new message from its turn', async () => {
  const t = await setup();
  const carol = await signup('Carol');
  const other = await befriend(t.alice, carol);
  for (let i = 0; i < SCHEDULED_MAX; i++) await t.overdue(await t.add(), 5 * MINUTE + i);
  await t.sql("UPDATE scheduled SET state = 'unsure', next_at = ?", Date.now() - 10);
  const fresh = await t.add({ roomId: other });
  await t.overdue(fresh, 1000);
  const calls = await t.reach({ send: (real, id) => (id === fresh ? real() : lost()) });
  await t.ring();
  expect(calls.send).toContain(fresh);
  expect(calls.send).toHaveLength(SCHEDULED_MAX);
});

it('stored but the answer was lost: cancel says not_found, and nothing is sent twice', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  await t.reach({ send: answerLost });
  await t.ring();
  expect(await t.row(id)).toMatchObject({ state: 'unsure' });
  await t.reach();
  expect(await t.cancel(id)).toEqual({ ok: false, reason: 'not_found' });
  expect(await t.rows()).toEqual([]);
  expect(await t.alarm()).toBeNull();
  expect(await t.messages()).toHaveLength(1);
});

it('stored but the answer was lost: the next try finds it there, once', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  await t.reach({ send: answerLost });
  await t.ring();
  await t.reach();
  await t.overdue(id);
  await t.ring();
  expect(await t.rows()).toEqual([]);
  expect(await t.messages()).toHaveLength(1);
});

it('not stored and the answer was lost: cancel works, and it is never sent', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  await t.reach({ send: lost });
  await t.ring();
  await t.reach();
  expect(await t.cancel(id)).toEqual({ ok: true, items: [] });
  expect(await t.alarm()).toBeNull();
  await t.again();
  expect(await t.messages()).toEqual([]);
});

it('stored but the answer was lost: a patch and a second put are told so', async () => {
  const t = await setup();
  const [one, two] = [await t.add(), await t.add()];
  await t.overdue(one);
  await t.overdue(two);
  await t.reach({ send: answerLost });
  await t.ring();
  await t.reach();
  expect(await t.patch(one, { text: 'edited' })).toEqual({ ok: false, reason: 'not_found' });
  expect(await t.put({ id: two, text: 'edited' })).toEqual({ ok: false, reason: 'sent' });
  expect(await t.rows()).toEqual([]);
  expect((await t.messages()).map((m) => m.text)).toEqual(['secret words', 'secret words']);
});

it('not stored and the answer was lost: an edit is what goes out', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  await t.reach({ send: lost });
  await t.ring();
  await t.reach();
  expect(await t.patch(id, { text: 'edited' })).toMatchObject({ ok: true, items: [{ text: 'edited', state: 'unsure' }] });
  await t.overdue(id);
  await t.ring();
  expect(await t.messages()).toMatchObject([{ id, text: 'edited' }]);
});

it('while the room can not say, cancel and patch change nothing', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  await t.reach({ send: lost, state: lost });
  await t.ring();
  const before = await t.row(id);
  const unavailable = { ok: false, reason: 'unavailable' };
  expect(await t.cancel(id)).toEqual(unavailable);
  expect(await t.patch(id, { text: 'new', sendAt: Date.now() + HOUR })).toEqual(unavailable);
  expect(await t.put({ id, text: 'new' })).toEqual(unavailable);
  expect(await t.sendNow(id)).toEqual(unavailable);
  expect(await t.row(id)).toEqual(before);
});

it('cancel during a send waits for it', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  const g = gate();
  const calls = await t.reach({ send: async (real) => (await g.opened, real()) });
  const round = t.ring();
  await vi.waitFor(() => expect(calls.send).toHaveLength(1));
  expect(await t.hub.scheduleList(t.roomId)).toMatchObject([{ id, state: 'sending' }]);
  let answer: unknown;
  const cancelled = t.cancel(id).then((r) => (answer = r));
  await new Promise((r) => setTimeout(r, 50));
  expect(answer).toBeUndefined();
  g.open();
  await cancelled;
  expect(answer).toEqual({ ok: false, reason: 'not_found' });
  await round;
  expect(await t.messages()).toHaveLength(1);
});

it('cancel and send-now, both waiting for the same try: once cancelled, it is not sent', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  const g = gate();
  let refuse = true;
  const calls = await t.reach({
    send: async (real) => {
      if (!refuse) return real();
      await g.opened;
      return { ok: false, reason: 'not_allowed' };
    },
  });
  const round = t.ring();
  await vi.waitFor(() => expect(calls.send).toHaveLength(1));
  // Both are in the hub, waiting, before the try ends: they go on in the same turn.
  const both = runInDurableObject(t.hub, (inst: UserHub) =>
    Promise.all([inst.scheduleCancel(t.me, t.roomId, id), inst.scheduleSendNow(t.me, t.roomId, id)]),
  );
  await new Promise((r) => setTimeout(r, 20));
  g.open();
  await vi.waitFor(() => expect(calls.send).toHaveLength(2));
  refuse = false;
  expect(await both).toEqual([
    { ok: true, items: [] },
    { ok: false, reason: 'not_found' },
  ]);
  await round;
  expect(calls.send).toHaveLength(2);
  expect(await t.messages()).toEqual([]);
});

it('a room that answered before the latest try is asked again', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  await t.reach({ send: lost });
  await t.ring();
  // The room says "not here", and the answer is slow; meanwhile a try stores the message and loses its own.
  const g = gate();
  let first = true;
  const calls = await t.reach({
    send: answerLost,
    state: async (real) => {
      const answer = await real();
      if (first) {
        first = false;
        await g.opened;
      }
      return answer;
    },
  });
  const cancelled = t.cancel(id);
  await vi.waitFor(() => expect(calls.state).toHaveLength(1));
  await t.sql('UPDATE scheduled SET next_at = ?', Date.now() - 1);
  await t.ring();
  expect(await t.row(id)).toMatchObject({ state: 'unsure' });
  g.open();
  expect(await cancelled).toEqual({ ok: false, reason: 'not_found' });
  expect(await t.messages()).toHaveLength(1);
  expect(await t.rows()).toEqual([]);
});

it('one cancelled while an earlier one is being sent stays unsent', async () => {
  const t = await setup();
  const [first, second, third] = [await t.add(), await t.add(), await t.add()];
  await t.overdue(first, 3000);
  await t.overdue(second, 2000);
  await t.overdue(third, 1000);
  const g = gate();
  const calls = await t.reach({ send: async (real, id) => (id === first && (await g.opened), real()) });
  const round = t.ring();
  await vi.waitFor(() => expect(calls.send).toHaveLength(1));
  expect((await t.cancel(second)).ok).toBe(true);
  expect((await t.patch(third, { text: 'edited' })).ok).toBe(true);
  g.open();
  await round;
  expect((await t.messages()).map((m) => [m.id, m.text])).toEqual([
    [first, 'secret words'],
    [third, 'edited'],
  ]);
});

it('a slow put does not bring back what was cancelled after it', async () => {
  const t = await setup();
  const id = uuid();
  const g = gate();
  let first = true;
  const calls = await t.reach({
    state: async (real) => {
      const answer = await real();
      if (first) {
        first = false;
        await g.opened;
      }
      return answer;
    },
  });
  // The device gave up on this one and tried again, and then its person cancelled.
  const slow = t.put({ id });
  await vi.waitFor(() => expect(calls.state).toHaveLength(1));
  expect((await t.put({ id })).ok).toBe(true);
  expect(await t.cancel(id)).toEqual({ ok: true, items: [] });
  g.open();
  expect(await slow).toEqual({ ok: false, reason: 'unavailable' });
  expect(await t.rows()).toEqual([]);
});

/** Holds the hub's first question to the room: it was answered then, and the hub hears it when the test opens. */
async function slowFirstAnswer(t: Awaited<ReturnType<typeof setup>>, said?: State) {
  const g = gate();
  let first = true;
  const calls = await t.reach({
    state: async (real) => {
      if (!first) return real();
      first = false;
      const answer = said ?? (await real());
      await g.opened;
      return answer;
    },
  });
  const asked = () => vi.waitFor(() => expect(calls.state).toHaveLength(1));
  return { calls, asked, open: g.open };
}

it.each([
  ['the room says yes', undefined],
  ['the room has to be healed', { canSend: false, sent: false }],
])('a slow put does not undo an edit made after it: %s', async (_name, said) => {
  const t = await setup();
  const i = t.input({ text: 'old' });
  const slow = await slowFirstAnswer(t, said);
  const older = t.hub.schedulePut(t.me, i);
  await slow.asked();
  // The device gave up waiting and asked again; then its person changed the message.
  expect((await t.hub.schedulePut(t.me, i)).ok).toBe(true);
  const sendAt = Date.now() + 3 * HOUR;
  expect((await t.patch(i.id, { text: 'edited', sendAt })).ok).toBe(true);
  slow.open();
  expect(await older).toEqual({ ok: false, reason: 'unavailable' });
  expect(await t.rows()).toMatchObject([{ id: i.id, text: 'edited', send_at: sendAt, next_at: sendAt }]);
  expect(await t.alarm()).toBe(sendAt);
});

it('a slow put does not replace a newer one with other words', async () => {
  const t = await setup();
  const id = uuid();
  const slow = await slowFirstAnswer(t);
  const older = t.put({ id, text: 'old' });
  await slow.asked();
  expect((await t.put({ id, text: 'new' })).ok).toBe(true);
  slow.open();
  expect(await older).toEqual({ ok: false, reason: 'unavailable' });
  expect(await t.rows()).toMatchObject([{ id, text: 'new' }]);
});

it('a slow put that asks for what is there already is told ok', async () => {
  const t = await setup();
  const i = t.input();
  const slow = await slowFirstAnswer(t);
  const older = t.hub.schedulePut(t.me, i);
  await slow.asked();
  expect((await t.hub.schedulePut(t.me, i)).ok).toBe(true);
  slow.open();
  expect(await older).toMatchObject({ ok: true, items: [{ id: i.id }] });
  expect(await t.rows()).toHaveLength(1);
});

it('a slow put finds out that the message was sent while it waited', async () => {
  const t = await setup();
  const id = uuid();
  const gates = [gate(), gate()];
  const calls = await t.reach({
    state: async (real) => {
      const mine = gates[calls.state.length - 1];
      const answer = await real();
      await mine?.opened;
      return answer;
    },
  });
  const first = t.put({ id });
  await vi.waitFor(() => expect(calls.state).toHaveLength(1));
  const second = t.put({ id, text: 'other words' });
  await vi.waitFor(() => expect(calls.state).toHaveLength(2));
  gates[0]!.open();
  expect((await first).ok).toBe(true);
  await t.overdue(id);
  await t.ring();
  expect(await t.messages()).toHaveLength(1);
  // The room told the second put "not here" before that.
  gates[1]!.open();
  expect(await second).toEqual({ ok: false, reason: 'sent' });
  expect(await t.rows()).toEqual([]);
});

it('a slow put does not schedule what a cancel found gone', async () => {
  const t = await setup();
  const id = uuid();
  const slow = await slowFirstAnswer(t);
  const older = t.put({ id });
  await slow.asked();
  expect(await t.cancel(id)).toEqual({ ok: false, reason: 'not_found' });
  slow.open();
  expect(await older).toEqual({ ok: false, reason: 'unavailable' });
  expect(await t.rows()).toEqual([]);
  expect(await t.alarm()).toBeNull();
});

it.each([
  ['cancel', 'patch'],
  ['patch', 'patch'],
  ['sendNow', 'patch'],
  ['put', 'patch'],
  ['cancel', 'put'],
] as const)('after a lost try, a slow %s does not undo a newer %s', async (command, newer) => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  await t.reach({ send: lost });
  await t.ring();
  const slow = await slowFirstAnswer(t);
  const older = {
    cancel: () => t.cancel(id),
    patch: () => t.patch(id, { text: 'old' }),
    sendNow: () => t.sendNow(id),
    put: () => t.put({ id, text: 'old' }),
  }[command]();
  await slow.asked();
  const edit = { text: 'edited', sendAt: Date.now() + 3 * HOUR };
  expect((await (newer === 'patch' ? t.patch(id, edit) : t.put({ id, ...edit }))).ok).toBe(true);
  slow.open();
  expect(await older).toEqual({ ok: false, reason: 'unavailable' });
  expect(await t.rows()).toMatchObject([{ id, text: 'edited', send_at: edit.sendAt, state: 'waiting' }]);
  expect(slow.calls.send).toEqual([]);
});

it('a newer cancel is not refused because an older edit was answered while it waited', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  const g = gate();
  const calls = await t.reach({ send: async () => (await g.opened, lost()) });
  const round = t.ring();
  await vi.waitFor(() => expect(calls.send).toHaveLength(1));
  const both = runInDurableObject(t.hub, (inst: UserHub) =>
    Promise.all([inst.schedulePatch(t.me, t.roomId, id, { text: 'edited' }), inst.scheduleCancel(t.me, t.roomId, id)]),
  );
  await new Promise((r) => setTimeout(r, 20));
  g.open();
  const [edited, cancelled] = await both;
  expect(edited.ok).toBe(true);
  expect(cancelled).toEqual({ ok: true, items: [] });
  await round;
  expect(await t.rows()).toEqual([]);
});

it('two puts of one id at once leave one row', async () => {
  const t = await setup();
  const i = t.input();
  const both = await Promise.all([t.hub.schedulePut(t.me, i), t.hub.schedulePut(t.me, i)]);
  expect(both.map((r) => r.ok)).toEqual([true, true]);
  expect(await t.rows()).toHaveLength(1);
});

it('a row left at sending by a dead hub is taken as unsure', async () => {
  const t = await setup();
  const [gone, there] = [await t.add(), await t.add()];
  await t.sql("UPDATE scheduled SET state = 'sending'");
  await roomStub(t.roomId).send(t.me, { id: there, text: 'secret words' });
  await evictDurableObject(t.hub);
  const calls = await t.reach();
  expect((await t.cancel(gone)).ok).toBe(true);
  expect(await t.cancel(there)).toEqual({ ok: false, reason: 'not_found' });
  expect(calls.state).toEqual([gone, there]);
});

it('a hub that dies during a send-now tries again soon, not at the old time', async () => {
  const t = await setup();
  const id = await t.add({ sendAt: Date.now() + 24 * HOUR });
  const g = gate();
  const calls = await t.reach({ send: async (real) => (await g.opened, real()) });
  const now = t.sendNow(id);
  await vi.waitFor(() => expect(calls.send).toHaveLength(1));
  // What storage holds at this moment is what the next hub starts from.
  expect(await t.row(id)).toMatchObject({ state: 'sending' });
  expect(await t.alarm()).toBeLessThan(Date.now() + MINUTE);
  g.open();
  expect(await now).toEqual({ ok: true, items: [] });
});

it('a send-now that takes long does not make the alarm ring in a loop, or send twice', async () => {
  const t = await setup();
  const id = await t.add();
  const g = gate();
  const calls = await t.reach({ send: async (real) => (await g.opened, real()) });
  const now = t.sendNow(id);
  await vi.waitFor(() => expect(calls.send).toHaveLength(1));
  await t.sql('UPDATE scheduled SET next_at = ?', Date.now() - 1);
  await t.ring();
  expect(calls.send).toHaveLength(1);
  expect(await t.alarm()).toBeGreaterThan(Date.now());
  g.open();
  expect(await now).toEqual({ ok: true, items: [] });
  expect(await t.messages()).toHaveLength(1);
});

it('a closed room fails at once, a room that lost its members is healed first', async () => {
  const t = await setup();
  const lostMembers = () => runInDurableObject(roomStub(t.roomId), (_i, s) => void s.storage.sql.exec('DELETE FROM members'));
  const healed = await t.add();
  await t.overdue(healed);
  await lostMembers();
  await t.ring();
  expect((await t.messages()).map((m) => m.id)).toEqual([healed]);
  await lostMembers();
  const id = await t.add();

  await t.overdue(id);
  await unfriend(env, t.me, t.bob.user.id);
  const calls = await t.reach();
  await t.ring();
  expect(calls.send).toEqual([id, id]);
  expect(await t.hub.scheduleList(t.roomId)).toMatchObject([{ id, state: 'failed' }]);
  expect(await t.alarm()).toBeNull();
  // It waits for its sender now: no more tries.
  await t.again();
  expect(calls.send).toHaveLength(2);
  expect(await t.messages()).toHaveLength(1);
});

it('a failure is told once each time, and not when the sender is there to see it', async () => {
  const t = await setup();
  const id = await t.add();
  await unfriend(env, t.me, t.bob.user.id);
  await t.overdue(id);
  const told = await runInDurableObject(t.hub, async (_i, state) => {
    const failed = vi.fn(async () => undefined);
    const changed = async () => undefined;
    const mine = new Schedule(state, env, { userId: () => t.me, revoked: () => false, changed, failed });
    await mine.run();
    await mine.run();
    const once = failed.mock.calls.length;
    const refused = await mine.sendNow(t.roomId, id);
    const still = failed.mock.calls.length;
    await mine.patch(t.roomId, id, { sendAt: Date.now() + HOUR });
    state.storage.sql.exec('UPDATE scheduled SET next_at = 1');
    await mine.run();
    return { once, still, refused, calls: failed.mock.calls };
  });
  expect(told.once).toBe(1);
  expect(told.refused).toEqual({ ok: false, reason: 'not_allowed' });
  expect(told.still).toBe(1);
  const row = { id, roomId: t.roomId, peerId: t.bob.user.id };
  expect(told.calls).toEqual([[row], [row]]);
});

it('a reply whose original is gone goes out without it', async () => {
  const t = await setup();
  const id = await t.add({ replyToId: uuid() });
  await t.overdue(id);
  await t.ring();
  expect(await t.messages()).toMatchObject([{ id, reply_to_id: null }]);
  expect(await t.rows()).toEqual([]);
});

it('ten minutes of trouble: sent once. over an hour: asked about, never sent', async () => {
  const t = await setup();
  const [late, tooLate, wasSent, unknown] = [await t.add(), await t.add(), await t.add(), await t.add()];
  await t.overdue(late, 10 * MINUTE);
  await t.reach({ send: async () => ({ ok: false, reason: 'invalid' }) });
  await t.ring();
  const waiting = (await t.row(late))!;
  expect(waiting).toMatchObject({ state: 'unsure' });
  // Half as long again as it has waited, and never more than five minutes.
  expect(waiting.next_at).toBeGreaterThan(Date.now() + 4 * MINUTE);
  expect(waiting.next_at).toBeLessThanOrEqual(Date.now() + 5 * MINUTE);
  await t.sql('UPDATE scheduled SET next_at = ? WHERE id = ?', Date.now() - 1, late);
  await t.reach();
  await t.ring();
  expect((await t.messages()).map((m) => m.id)).toEqual([late]);

  await roomStub(t.roomId).send(t.me, { id: wasSent, text: 'secret words' });
  for (const id of [tooLate, wasSent, unknown]) await t.overdue(id, SCHEDULE_LATE_MS + MINUTE);
  const calls = await t.reach({ state: (real, id) => (id === unknown ? lost() : real()) });
  await t.ring();
  expect(calls.send).toEqual([]);
  expect(calls.state.sort()).toEqual([tooLate, wasSent, unknown].sort());
  const left = await t.hub.scheduleList(t.roomId);
  expect(left.map((m) => [m.id, m.state])).toEqual([
    [tooLate, 'failed'],
    [unknown, 'unsure'],
  ]);
  expect(await t.alarm()).toBeGreaterThan(Date.now());
});

it('moving one that is being asked about waits for the answer', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id, SCHEDULE_LATE_MS + MINUTE);
  const g = gate();
  const calls = await t.reach({ state: async (real) => (await g.opened, real()) });
  const round = t.ring();
  await vi.waitFor(() => expect(calls.state).toHaveLength(1));
  const sendAt = Date.now() + HOUR;
  const moved = t.patch(id, { sendAt });
  await new Promise((r) => setTimeout(r, 20));
  g.open();
  expect(await moved).toMatchObject({ ok: true, items: [{ id, sendAt, state: 'waiting' }] });
  await round;
  expect(await t.row(id)).toMatchObject({ state: 'waiting', next_at: sendAt });
});

it('patch changes text and time, and refuses bad ones', async () => {
  const t = await setup();
  const id = await t.add();
  const sendAt = Date.now() + 5 * HOUR;
  expect(await t.patch(id, { text: 'edited' })).toMatchObject({ ok: true, items: [{ text: 'edited', state: 'waiting' }] });
  expect(await t.patch(id, { sendAt })).toMatchObject({ ok: true, items: [{ text: 'edited', sendAt }] });
  expect(await t.alarm()).toBe(sendAt);
  const invalid = { ok: false, reason: 'invalid' };
  expect(await t.patch(id, { text: '' })).toEqual(invalid);
  expect(await t.patch(id, { text: 'ok', sendAt: Date.now() - 1 })).toEqual(invalid);
  expect(await t.patch(id, {})).toEqual(invalid);
  expect(await t.row(id)).toMatchObject({ text: 'edited', send_at: sendAt });
  expect(await t.patch(uuid(), { text: 'x' })).toEqual({ ok: false, reason: 'not_found' });
});

it('patch of a failed row puts it back in line', async () => {
  const t = await setup();
  const id = await t.add();
  await t.sql("UPDATE scheduled SET state = 'failed'");
  expect(await t.patch(id, { text: 'edited' })).toMatchObject({ ok: true, items: [{ text: 'edited', state: 'failed' }] });
  expect(await t.alarm()).toBeNull();
  const sendAt = Date.now() + 2 * HOUR;
  expect(await t.patch(id, { sendAt })).toMatchObject({ ok: true, items: [{ sendAt, state: 'waiting' }] });
  expect(await t.alarm()).toBe(sendAt);
});

it('sendNow sends at once; when the room is out of reach the row keeps trying', async () => {
  const t = await setup();
  const [id, other] = [await t.add({ text: 'now' }), await t.add()];
  expect(await t.sendNow(id)).toMatchObject({ ok: true, items: [{ id: other }] });
  expect(await t.messages()).toMatchObject([{ id, text: 'now' }]);

  await t.reach({ send: lost });
  expect(await t.sendNow(other)).toEqual({ ok: false, reason: 'unavailable' });
  const left = (await t.row(other))!;
  expect(left.state).toBe('unsure');
  expect(Math.abs((left.send_at as number) - Date.now())).toBeLessThan(MINUTE);
  expect(await t.alarm()).toBe(left.next_at);
  expect(left.next_at).toBeLessThan(Date.now() + MINUTE);
  await t.reach();
  await t.sql('UPDATE scheduled SET next_at = ?', Date.now() - 1);
  await t.ring();
  expect(await t.messages()).toHaveLength(2);
});

it('a hub that wakes with rows and no alarm sets it', async () => {
  const t = await setup();
  const sendAt = Date.now() + HOUR;
  await t.add({ sendAt });
  await runInDurableObject(t.hub, (_i, s) => s.storage.deleteAlarm());
  await evictDurableObject(t.hub);
  expect(await t.alarm()).toBe(sendAt);
});

it("the reaction outbox's alarm is its own", async () => {
  const t = await setup();
  const room = roomStub(t.roomId);
  const theirs = uuid();
  await room.send(t.bob.user.id, { id: theirs, text: 'hello' });
  await runInDurableObject(room, async (_i, s) => {
    const notice = { roomId: t.roomId, messageId: theirs, cursor: 99, change: { actor: t.me, previous: null, emoji: '👍', active: true, at: Date.now() } };
    s.storage.sql.exec('INSERT INTO reaction_outbox VALUES (?, ?, ?)', 99, t.bob.user.id, JSON.stringify(notice));
    await s.storage.setAlarm(Date.now() + HOUR);
  });
  const id = await t.add();
  await t.overdue(id);
  await t.ring();
  expect((await t.messages()).map((m) => m.id)).toEqual([theirs, id]);
  expect(await runDurableObjectAlarm(room)).toBe(true);
  const { rows } = await hubOf(t.bob).activityPage(null, 30);
  expect(rows.map((r) => [r.kind, r.refId])).toContainEqual(['message.reaction', theirs]);
});

it('nothing logged names the words, the room or the message', async () => {
  const t = await setup();
  const id = await t.add();
  const quoting = async (): Promise<never> => {
    throw new Error(`secret words ${t.roomId} ${id}`);
  };
  await t.overdue(id);
  await t.reach({ send: quoting, state: quoting });
  await t.ring();
  await t.cancel(id);
  await t.overdue(id, SCHEDULE_LATE_MS + MINUTE);
  await t.ring();
  expect(logged.join('\n')).toContain('schedule-');
  for (const secret of ['secret words', t.roomId, id]) expect(logged.join('\n')).not.toContain(secret);
});

// ---- closed accounts and restored hubs -------------------------------------------------------------

const told = async (t: Awaited<ReturnType<typeof setup>>) =>
  (await t.hub.activityPage(null, 30)).rows.filter((r) => r.kind === 'schedule.failed');
/** What the restore route leaves in D1 while it restores this person's hub. */
const mark = (userId: string) =>
  env.DB.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').bind(restoringKey(userId), '1').run();
const unmark = (userId: string) => env.DB.prepare('DELETE FROM app_state WHERE key = ?').bind(restoringKey(userId)).run();
/** The restore route's call, on a hub that is not the session that armed. */
const OLD = 'the-session-that-armed';

it.each([
  ['disabled', (id: string) => [env.DB.prepare('UPDATE users SET disabled_at = 1 WHERE id = ?').bind(id)]],
  [
    'deleted',
    (id: string) => ['DELETE FROM sessions WHERE user_id = ?', 'DELETE FROM users WHERE id = ?'].map((q) => env.DB.prepare(q).bind(id)),
  ],
])('a disabled or deleted account sends nothing, even when kickAll never reached the hub: %s', async (_name, close) => {
  const t = await setup();
  const [due, , failed] = [await t.add(), await t.add(), await t.add()];
  await t.overdue(due);
  await t.sql("UPDATE scheduled SET state = 'failed' WHERE id = ?", failed);
  // Only D1 knows: the room is still open to this person.
  await env.DB.batch(close(t.me));
  expect(await roomStub(t.roomId).canSend(t.me)).toBe(true);
  const calls = await t.reach();
  await t.ring();
  expect(calls).toEqual({ send: [], state: [] });
  expect(await t.messages()).toEqual([]);
  expect(await t.rows()).toEqual([]);
  expect(await t.alarm()).toBeNull();
  expect(await told(t)).toEqual([]);
});

it('kickAll during a round: what has not gone out yet never does', async () => {
  const t = await setup();
  const [first, second] = [await t.add(), await t.add()];
  await t.overdue(first, 2000);
  await t.overdue(second, 1000);
  const g = gate();
  const calls = await t.reach({ send: async () => (await g.opened, lost()) });
  const round = t.ring();
  await vi.waitFor(() => expect(calls.send).toEqual([first]));
  await t.hub.kickAll();
  g.open();
  await round;
  expect(calls.send).toEqual([first]);
  expect(await t.rows()).toEqual([]);
  expect(await t.alarm()).toBeNull();
});

it('a put that waited for its room while kickAll came schedules nothing', async () => {
  const t = await setup();
  const slow = await slowFirstAnswer(t);
  const put = t.put();
  await slow.asked();
  await t.hub.kickAll();
  slow.open();
  expect(await put).toEqual({ ok: false, reason: 'not_allowed' });
  expect(await t.rows()).toEqual([]);
  expect(await t.alarm()).toBeNull();
});

it('D1 out of reach: nothing is sent, and it is tried again', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  const before = await t.rows();
  const calls = await t.reach();
  const useDb = (DB: unknown) =>
    runInDurableObject(t.hub, (inst: UserHub) => void ((inst.schedule as unknown as { env: unknown }).env = { ...env, DB }));
  await useDb({ prepare: () => ({ bind: () => ({ first: lost }) }) });
  await t.ring();
  expect(calls).toEqual({ send: [], state: [] });
  expect(await t.rows()).toEqual(before);
  expect(await t.alarm()).toBeGreaterThan(Date.now());
  expect(await t.alarm()).toBeLessThanOrEqual(Date.now() + MINUTE);
  await useDb(env.DB);
  await t.ring();
  expect((await t.messages()).map((m) => m.id)).toEqual([id]);
});

it('while a hub is being restored nothing goes out, however late afterRestore is', async () => {
  const t = await setup();
  const id = await t.add();
  await t.overdue(id);
  const before = await t.rows();
  await mark(t.me);
  const calls = await t.reach();
  for (let i = 0; i < 3; i++) {
    await t.ring();
    expect(await t.alarm()).toBeGreaterThan(Date.now() + 50_000);
    expect(await t.alarm()).toBeLessThanOrEqual(Date.now() + MINUTE);
  }
  expect(calls).toEqual({ send: [], state: [] });
  // The restored hub starts without an alarm, or with an old one: it asks D1 all the same.
  await runInDurableObject(t.hub, (_i, s) => s.storage.deleteAlarm());
  await evictDurableObject(t.hub);
  expect(await t.ring()).toBe(true);
  expect(await t.messages()).toEqual([]);
  expect(await t.rows()).toEqual(before);
  // Nothing was restored after all: it goes on where it was.
  await unmark(t.me);
  await t.ring();
  expect((await t.messages()).map((m) => m.id)).toEqual([id]);
});

it('a command that reaches the restored hub past the route changes nothing until the restore is finished', async () => {
  const t = await setup();
  const [sent, waiting] = [await t.add(), await t.add()];
  await roomStub(t.roomId).send(t.me, { id: sent, text: 'secret words' });
  const before = await t.rows();
  // The route read D1 before the mark was there; the restart came before the command did.
  await mark(t.me);
  await evictDurableObject(t.hub);
  const calls = await t.reach();
  const unavailable = { ok: false, reason: 'unavailable' };
  expect(await t.cancel(sent)).toEqual(unavailable);
  expect(await t.patch(sent, { text: 'edited' })).toEqual(unavailable);
  expect(await t.put()).toEqual(unavailable);
  expect(await t.sendNow(waiting)).toEqual(unavailable);
  expect(calls).toEqual({ send: [], state: [] });
  expect(await t.rows()).toEqual(before);
  expect(await t.hub.scheduleList(t.roomId)).toHaveLength(2);

  await t.hub.afterRestore(OLD);
  await unmark(t.me);
  expect(await t.cancel(sent)).toEqual({ ok: false, reason: 'not_found' });
  expect((await t.sendNow(waiting)).ok).toBe(true);
  expect((await t.messages()).map((m) => m.id)).toEqual([sent, waiting]);
});

it('afterRestore drops what was sent and holds the rest for the sender', async () => {
  const t = await setup();
  const [sent, sentLater, waiting, tried, unknown] = [await t.add(), await t.add(), await t.add(), await t.add(), await t.add()];
  for (const id of [sent, sentLater]) await roomStub(t.roomId).send(t.me, { id, text: 'secret words' });
  // Failed at the time of the bookmark, and sent by its person after that.
  await t.sql("UPDATE scheduled SET state = 'failed' WHERE id = ?", sentLater);
  await t.sql("UPDATE scheduled SET state = 'unsure' WHERE id = ?", tried);
  await t.overdue(waiting);
  const mine = await openSocket(t.alice.cookie);
  const calls = await t.reach({ state: (real, id) => (id === unknown ? lost() : real()) });

  expect(await t.hub.afterRestore(OLD)).toEqual({ ok: true });
  const left = await t.hub.scheduleList(t.roomId);
  expect(left.map((m) => [m.id, m.state]).sort()).toEqual([waiting, tried, unknown].map((id) => [id, 'failed']).sort());
  expect(await t.alarm()).toBeNull();
  expect(await told(t)).toEqual([]);
  expect(await mine.next()).toEqual({ t: 'scheduled.changed', roomId: t.roomId });
  await t.again();
  expect(calls.send).toEqual([]);
  expect(await t.messages()).toHaveLength(2);

  // Its sender says so: now it goes.
  expect((await t.sendNow(waiting)).ok).toBe(true);
  expect((await t.messages()).map((m) => m.id)).toEqual([sent, sentLater, waiting]);
  mine.ws.close();
});

it('after a restore, a message its room could not be asked about is not reported as cancelled or changed when it was sent', async () => {
  const t = await setup();
  const [one, two, three] = [await t.add(), await t.add(), await t.add()];
  for (const id of [one, two]) await roomStub(t.roomId).send(t.me, { id, text: 'secret words' });
  await t.reach({ state: lost });
  await t.hub.afterRestore(OLD);
  expect(await t.cancel(one)).toEqual({ ok: false, reason: 'unavailable' });
  await t.reach();
  expect(await t.cancel(one)).toEqual({ ok: false, reason: 'not_found' });
  expect(await t.patch(two, { text: 'edited', sendAt: Date.now() + HOUR })).toEqual({ ok: false, reason: 'not_found' });
  expect(await t.cancel(three)).toEqual({ ok: true, items: [] });
  expect(await t.messages()).toHaveLength(2);
});

it('afterRestore asked again leaves alone what its person has confirmed since', async () => {
  const t = await setup();
  const [again, held] = [await t.add(), await t.add()];
  await t.hub.afterRestore(OLD);
  const sendAt = Date.now() + 2 * HOUR;
  expect((await t.patch(again, { sendAt })).ok).toBe(true);
  const fresh = await t.add({ sendAt: sendAt + HOUR });
  expect(await t.hub.afterRestore(OLD)).toEqual({ ok: true });
  expect(await t.row(again)).toMatchObject({ state: 'waiting', next_at: sendAt });
  expect(await t.row(fresh)).toMatchObject({ state: 'waiting' });
  expect(await t.row(held)).toMatchObject({ state: 'failed' });
  expect(await t.alarm()).toBe(sendAt);
});
