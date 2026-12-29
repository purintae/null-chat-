import { createExecutionContext, env, evictDurableObject, runDurableObjectAlarm, runInDurableObject, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoomSummary, ServerMsg } from '../../src/shared/protocol';
import type { ChatRoom } from '../../src/worker/do/chatroom';
import type { Pitr } from '../../src/worker/do/pitr';
import type { UserHub } from '../../src/worker/do/userhub';
import { ArmedRestore } from '../../src/worker/do/pitr';
import { restoringKey } from '../../src/worker/do/schedule';
import { announceRoomReset, restoreRetry } from '../../src/worker/http/restore';
import worker from '../../src/worker/index';
import { get, openSocket, ORIGIN, post, signup, type TestSocket } from './helpers';

// TEST-ONLY restore token. It protects nothing.
const TOKEN = 'test-only-restore-token-0123456789abcdef';
const DAY = 24 * 60 * 60 * 1000;

const uuid = (): string => crypto.randomUUID();
const roomStub = (name: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(name));
const hubStub = (name: string) => env.USER_HUB.get(env.USER_HUB.idFromName(name));

type U = Awaited<ReturnType<typeof signup>>;

async function friends(): Promise<{ a: U; b: U; roomId: string }> {
  const a = await signup('Alice');
  const b = await signup('Bob');
  await post('/api/friends/requests', { username: b.user.username }, a.cookie);
  await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
  const row = await env.DB.prepare('SELECT room_id FROM room_members WHERE user_id = ?').bind(a.user.id).first<{ room_id: string }>();
  return { a, b, roomId: row!.room_id };
}

async function newRoom(...users: string[]): Promise<ReturnType<typeof roomStub>> {
  const roomId = uuid();
  const stub = roomStub(roomId);
  await stub.init(roomId, users.map((userId) => ({ userId, role: 'member' as const })));
  return stub;
}

async function nextOfType(s: TestSocket, t: ServerMsg['t']): Promise<ServerMsg> {
  for (let i = 0; i < 10; i++) {
    const m = await s.next();
    if (m.t === t) return m;
  }
  throw new Error(`no ${t}`);
}

/** Calls a method in-process so an expected throw does not surface as an uncaught RPC error. */
async function rejection(stub: ReturnType<typeof roomStub>, call: (i: ChatRoom) => Promise<unknown>): Promise<boolean> {
  return runInDurableObject(stub, async (i: ChatRoom) => {
    try {
      await call(i);
      return false;
    } catch {
      return true;
    }
  });
}

/**
 * What a real PITR restore leaves behind, done by hand (local dev has no PITR): the room as it was
 * when its newest cursor was `upTo`, with no floor (a state from before any restore).
 */
function rollBack(sql: SqlStorage, upTo: number): void {
  sql.exec('DELETE FROM messages WHERE seq > ?', upTo);
  sql.exec('DELETE FROM events WHERE cursor > ?', upTo);
  sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('next_cursor', ?)", String(upTo + 1));
  sql.exec("DELETE FROM meta WHERE key = 'reset_floor'");
}

/** A stand-in for the storage PITR calls; `restart` defaults to doing nothing (but logging). */
function fakePitr(log: string[], restart: () => void = () => log.push('restart')): Pitr {
  return {
    currentBookmark: async () => 'bm-now',
    bookmarkForTime: async (at) => {
      log.push(`bookmark:${at}`);
      return `bm@${at}`;
    },
    armRestore: async (bookmark) => {
      log.push(`arm:${bookmark}`);
      return `undo-of-${bookmark}`;
    },
    restart,
  };
}

/** POST /api/restore/<path> straight into the worker, with RESTORE_TOKEN set to `envToken` (undefined = unset). */
async function restoreCall(
  path: string,
  body: unknown,
  opts: {
    token?: string | null;
    origin?: string | null;
    envToken?: string | undefined;
    method?: string;
    bindings?: Partial<Cloudflare.Env>;
    /** A raw body instead of `JSON.stringify(body)`. */
    raw?: string;
  } = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin !== null) headers.Origin = origin;
  const token = opts.token === undefined ? TOKEN : opts.token;
  if (token !== null) headers['X-Restore-Token'] = token;
  const envToken = 'envToken' in opts ? opts.envToken : TOKEN;
  const method = opts.method ?? 'POST';
  const req = new Request(`${ORIGIN}/api/restore/${path}`, {
    method,
    headers,
    ...(method === 'GET' ? {} : { body: opts.raw ?? JSON.stringify(body) }),
  });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req as never, { ...env, ...opts.bindings, RESTORE_TOKEN: envToken }, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

afterEach(() => {
  vi.restoreAllMocks();
  restoreRetry.tries = 10;
  restoreRetry.waitMs = 200;
  restoreRetry.armTries = 3;
});

/** A ChatRoom namespace whose every stub is `stub`: for answers a real object cannot be made to give. */
function fakeRooms(stub: Record<string, unknown>): Cloudflare.Env['CHAT_ROOM'] {
  return { idFromName: (n: string) => env.CHAT_ROOM.idFromName(n), get: () => stub } as unknown as Cloudflare.Env['CHAT_ROOM'];
}

function fakeHubs(stub: Record<string, unknown>): Cloudflare.Env['USER_HUB'] {
  return { idFromName: (n: string) => env.USER_HUB.idFromName(n), get: () => stub } as unknown as Cloudflare.Env['USER_HUB'];
}

/** The real D1, except that the statements `broken` matches fail. */
const dbWithout = (broken: RegExp): D1Database =>
  ({
    prepare: (q: string) => {
      if (broken.test(q)) throw new Error('D1 down');
      return env.DB.prepare(q);
    },
  }) as unknown as D1Database;

/** Every key in `app_state`: the marks of the hubs being restored. */
const marks = async (): Promise<string[]> =>
  (await env.DB.prepare('SELECT key FROM app_state ORDER BY key').all<{ key: string }>()).results.map((r) => r.key);

describe('reset for cursors ahead', () => {
  it('a client whose cursor is ahead gets reset on hello, reloads, and sees messages sent after', async () => {
    const { a, b, roomId } = await friends();
    await roomStub(roomId).send(a.user.id, { id: uuid(), text: 'one' });
    await roomStub(roomId).send(a.user.id, { id: uuid(), text: 'two' });
    const sb = await openSocket(b.cookie);

    // Bob's device holds cursor 40: events the room no longer has.
    sb.ws.send(JSON.stringify({ t: 'hello', cursors: { [roomId]: 40 } }));
    expect(await nextOfType(sb, 'reset')).toEqual({ t: 'reset', roomId });

    // The reload, as the client does it: lastCursor first, then the history page.
    const rooms = (await (await get('/api/rooms', b.cookie)).json()) as RoomSummary[];
    const lastCursor = rooms.find((r) => r.id === roomId)!.lastCursor;
    const history = (await (await get(`/api/rooms/${roomId}/messages`, b.cookie)).json()) as { text: string }[];
    expect(history.map((m) => m.text)).toEqual(['one', 'two']);

    // A message sent after the reload continues right after that cursor, so the device applies it.
    const sa = await openSocket(a.cookie);
    sa.ws.send(JSON.stringify({ t: 'send', roomId, id: uuid(), text: 'three' }));
    const live = await nextOfType(sb, 'events');
    expect(live).toMatchObject({ t: 'events', roomId, events: [{ cursor: lastCursor + 1, kind: 'message.created', message: { text: 'three' } }] });

    // The reloaded cursor is a normal hello again.
    sb.ws.send(JSON.stringify({ t: 'hello', cursors: { [roomId]: lastCursor + 1 } }));
    expect(await nextOfType(sb, 'events')).toEqual({ t: 'events', roomId, events: [] });
    sa.ws.close();
    sb.ws.close();
  });
});

describe('after a room restore (R51b floor)', () => {
  it('cursors at or below the floor reset, a reloaded cursor does not, and new events continue from it', async () => {
    const stub = await newRoom('alice', 'bob');
    for (let i = 1; i <= 5; i++) await stub.send('alice', { id: uuid(), text: `m${i}` });
    // The restore brought back the room as it was at cursor 3; the old session had handed out up to 5.
    await runInDurableObject(stub, (_i, s) => rollBack(s.storage.sql, 3));
    expect(await stub.afterRestore(5, 'the-old-instance')).toEqual({ ok: true, lastCursor: 6 });

    expect(await stub.eventsSince('bob', 4)).toEqual({ reset: true }); // inside (restoredLast, L_pre]
    expect(await stub.eventsSince('bob', 5)).toEqual({ reset: true });
    expect(await stub.eventsSince('bob', 2)).toEqual({ reset: true }); // ≤ restoredLast: reloads too
    expect(await stub.eventsSince('bob', 0)).toEqual({ reset: true });
    expect(await stub.eventsSince('bob', 7)).toEqual({ reset: true }); // ahead of the room

    // A device that reloads after the restore takes lastCursor from the summary and is never reset for it.
    const lastCursor = (await stub.summary('bob'))!.lastCursor;
    expect(lastCursor).toBe(6);
    expect(await stub.eventsSince('bob', lastCursor)).toEqual({ reset: false, events: [] });

    // The first new event is contiguous with that cursor.
    const sent = await stub.send('alice', { id: uuid(), text: 'after' });
    expect(sent).toMatchObject({ ok: true, seq: lastCursor + 1 });
    const r = await stub.eventsSince('bob', lastCursor);
    if (r.reset) throw new Error('unexpected reset');
    expect(r.events.map((e) => e.cursor)).toEqual([lastCursor + 1]);
    expect((await stub.history('bob', {}))!.map((m) => m.text)).toEqual(['m1', 'm2', 'm3', 'after']);
  });

  it('a second restore keeps cursors monotonic: nothing handed out is ever reused', async () => {
    const stub = await newRoom('alice', 'bob');
    for (let i = 1; i <= 5; i++) await stub.send('alice', { id: uuid(), text: `m${i}` });
    await runInDurableObject(stub, (_i, s) => rollBack(s.storage.sql, 3));
    await stub.afterRestore(5, 'first-old');
    await stub.send('alice', { id: uuid(), text: 'b1' }); // cursor 7
    await stub.send('alice', { id: uuid(), text: 'b2' }); // cursor 8
    const handedOut = 8;

    // Undo-like second restore: back to a state from before the first one (cursor 3, no floor).
    await runInDurableObject(stub, (_i, s) => rollBack(s.storage.sql, 3));
    expect(await stub.afterRestore(handedOut, 'second-old')).toEqual({ ok: true, lastCursor: handedOut + 1 });
    for (const c of [1, 3, 5, 6, 7, 8]) expect(await stub.eventsSince('bob', c), `cursor ${c}`).toEqual({ reset: true });
    expect(await stub.eventsSince('bob', handedOut + 1)).toEqual({ reset: false, events: [] });
    const next = await stub.send('alice', { id: uuid(), text: 'c1' });
    expect(next).toMatchObject({ ok: true, seq: handedOut + 2 });

    // A late afterRestore with an older L_pre never lowers anything; the cursor the restarted session
    // handed out since (c1 at 10) is covered too.
    expect(await stub.afterRestore(5, 'stale-old')).toEqual({ ok: true, lastCursor: handedOut + 3 });
    expect(await stub.eventsSince('bob', 8)).toEqual({ reset: true });
    expect(await stub.eventsSince('bob', handedOut + 2)).toEqual({ reset: true });
    expect(await stub.eventsSince('bob', handedOut + 3)).toEqual({ reset: false, events: [] });
  });

  it('the floor also covers events the restored session handed out before afterRestore ran (a long 502 gap)', async () => {
    const stub = await newRoom('alice', 'bob');
    for (let i = 1; i <= 5; i++) await stub.send('alice', { id: uuid(), text: `m${i}` }); // the old session: L_pre = 5
    await runInDurableObject(stub, (_i, s) => rollBack(s.storage.sql, 3));
    // The restored session runs without a floor for a while and hands out cursors 4..8 (some reused).
    for (let i = 1; i <= 5; i++) await stub.send('alice', { id: uuid(), text: `n${i}` });
    expect(await stub.afterRestore(5, 'the-old-instance')).toEqual({ ok: true, lastCursor: 9 });
    for (const c of [4, 5, 6, 7, 8]) expect(await stub.eventsSince('bob', c), `cursor ${c}`).toEqual({ reset: true });
    expect(await stub.eventsSince('bob', 9)).toEqual({ reset: false, events: [] });
    expect(await stub.send('alice', { id: uuid(), text: 'next' })).toMatchObject({ ok: true, seq: 10 });
  });

  it('a room that was never restored has no floor: cursor 0 and older cursors replay as before', async () => {
    const stub = await newRoom('alice', 'bob');
    await stub.send('alice', { id: uuid(), text: 'x' });
    const r = await stub.eventsSince('bob', 0);
    expect(r.reset).toBe(false);
  });
});

describe('ArmedRestore', () => {
  it('a synchronous throw from armRestore is a refusal: arm_failed, nothing armed', async () => {
    const arming = new ArmedRestore<{ undo: string }>();
    const pitr: Pitr = {
      ...fakePitr([]),
      armRestore: () => {
        throw new Error('sync refusal');
      },
    };
    expect(await arming.arm(pitr, 'bm', (undo) => ({ undo }))).toEqual({ ok: false, reason: 'arm_failed', detail: 'sync refusal' });
    expect(arming.active).toBe(false);
  });

  it('a throw while building the answer after arming is armed_incomplete: still armed, restart scheduled', async () => {
    const log: string[] = [];
    const arming = new ArmedRestore<{ undo: string }>();
    const r = await arming.arm(fakePitr(log), 'bm', () => {
      throw new Error('no such table: meta');
    });
    expect(r).toEqual({ ok: false, reason: 'armed_incomplete', undo: 'undo-of-bm', detail: 'no such table: meta' });
    expect(arming.active).toBe(true);
    expect(log).toEqual(['arm:bm', 'restart']);
  });
});

describe('ChatRoom PITR RPCs', () => {
  it('pitrRestore freezes writes, arms once, returns { undo, instance, lastCursor }, then restarts; asking again answers the same', async () => {
    const stub = await newRoom('alice', 'bob');
    const first = await stub.send('alice', { id: uuid(), text: 'kept' });
    if (!first.ok) throw new Error('send failed');
    const log: string[] = [];
    await runInDurableObject(stub, (i: ChatRoom) => {
      i.pitr = fakePitr(log);
    });

    expect(await stub.pitrBookmark(1234)).toBe('bm@1234');
    const pre = await stub.pitrBefore();
    expect(pre).toEqual({ instance: expect.any(String), before: 'bm-now', lastCursor: 1 });
    // Two calls at once share one arming.
    const [armed, again] = await Promise.all([stub.pitrRestore('bm-0', pre.instance), stub.pitrRestore('bm-0', pre.instance)]);
    expect(armed).toEqual({ ok: true, undo: 'undo-of-bm-0', instance: pre.instance, lastCursor: 1 });
    expect(again).toEqual(armed);
    // A later call answers the same result and schedules the restart again; the bookmark is armed once.
    expect(await stub.pitrRestore('bm-0', pre.instance)).toEqual(armed);
    expect(log).toEqual(['bookmark:1234', 'arm:bm-0', 'restart', 'restart', 'restart']);
    // Another bookmark is refused with the armed one; an older session's id arms nothing.
    expect(await stub.pitrRestore('bm-9', pre.instance)).toEqual({
      ok: false,
      reason: 'other_bookmark',
      armed: { undo: 'undo-of-bm-0', instance: pre.instance, lastCursor: 1 },
    });
    expect(await stub.pitrRestore('bm-0', 'an-older-session')).toEqual({ ok: false, reason: 'restarted' });

    // Frozen until the abort: nothing is acked and then rolled back.
    expect(await stub.send('alice', { id: uuid(), text: 'lost' })).toEqual({ ok: false, reason: 'invalid' });
    expect(await stub.edit('alice', (await stub.history('alice', {}))![0]!.id, 'edited')).toMatchObject({ ok: false });
    expect(await stub.unsend('alice', (await stub.history('alice', {}))![0]!.id)).toMatchObject({ ok: false });
    expect(await stub.pin('alice', (await stub.history('alice', {}))![0]!.id)).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await stub.unpin('alice', (await stub.history('alice', {}))![0]!.id)).toEqual({ ok: false, reason: 'not_allowed' });
    await stub.mark('bob', 'read', 1);
    expect(await rejection(stub, (i) => i.setCanSend('bob', false))).toBe(true);
    expect(await rejection(stub, (i) => i.init('x', []))).toBe(true);
    expect((await stub.summary('bob'))!.lastCursor).toBe(1);
    expect((await stub.history('bob', {}))!.map((m) => m.text)).toEqual(['kept']);

    // The same instance refuses afterRestore; a restarted one accepts.
    if (!armed.ok) throw new Error('not armed');
    expect(await stub.afterRestore(1, armed.instance)).toEqual({ ok: false });
  });

  it('pitrRestore that fails to arm answers arm_failed and leaves the room writable', async () => {
    const stub = await newRoom('alice', 'bob');
    await runInDurableObject(stub, (i: ChatRoom) => {
      i.pitr = {
        ...fakePitr([]),
        armRestore: async () => {
          throw new Error('bad bookmark');
        },
      };
    });
    const pre = await stub.pitrBefore();
    expect(await stub.pitrRestore('nope', pre.instance)).toEqual({ ok: false, reason: 'arm_failed', detail: 'bad bookmark' });
    expect(await stub.send('alice', { id: uuid(), text: 'still fine' })).toMatchObject({ ok: true });
  });

  it('isTarget: a room answers to its own id, a drill object to a drill- name, nothing else', async () => {
    const roomId = uuid();
    const stub = roomStub(roomId);
    await stub.init(roomId, [{ userId: 'alice', role: 'owner' }]);
    expect(await stub.isTarget(roomId)).toBe(true);
    expect(await stub.isTarget(uuid())).toBe(false);
    const drill = `drill-${uuid()}`;
    expect(await roomStub(drill).isTarget(drill)).toBe(true);
    const typo = uuid();
    expect(await roomStub(typo).isTarget(typo)).toBe(false); // an object that holds no room
  });
});

describe('UserHub PITR RPCs', () => {
  it('pitrRestore closes every socket with 1012 and returns { undo, instance } once; afterRestore refuses the same instance', async () => {
    const { a } = await friends();
    const s1 = await openSocket(a.cookie);
    const s2 = await openSocket(a.cookie);
    const hub = hubStub(a.user.id);
    const log: string[] = [];
    await runInDurableObject(hub, (i: UserHub) => {
      i.pitr = fakePitr(log);
    });
    expect(await hub.isTarget(a.user.id)).toBe(true);
    expect(await hub.isTarget(uuid())).toBe(false);
    const pre = await hub.pitrBefore();
    expect(pre).toEqual({ instance: expect.any(String), before: 'bm-now' });
    const armed = await hub.pitrRestore('bm-h', pre.instance);
    expect(armed).toEqual({ ok: true, undo: 'undo-of-bm-h', instance: pre.instance });
    expect(await hub.pitrRestore('bm-h', pre.instance)).toEqual(armed); // armed once
    expect((await s1.closed).code).toBe(1012);
    expect((await s2.closed).code).toBe(1012);
    expect(log).toEqual(['arm:bm-h', 'restart', 'restart']);
    expect(await hub.pitrRestore('bm-h', 'an-older-session')).toEqual({ ok: false, reason: 'restarted' });
    expect(await hub.afterRestore(pre.instance)).toEqual({ ok: false, reason: 'same_instance' });
  });

  it('afterRestore drops push subscriptions of sessions D1 no longer has live (revocation follows D1)', async () => {
    const { a } = await friends();
    const live = await env.DB.prepare('SELECT id FROM sessions WHERE user_id = ?').bind(a.user.id).first<{ id: string }>();
    const hub = hubStub(a.user.id);
    await runInDurableObject(hub, (_i: UserHub, s) => {
      s.storage.kv.put('userId', a.user.id);
      addPushSub(s, 'https://push.example.net/live', live!.id);
      addPushSub(s, 'https://push.example.net/revoked', 'a-session-revoked-after-the-bookmark');
    });
    expect(await hub.afterRestore('an-older-instance')).toEqual({ ok: true });
    const left = await runInDurableObject(hub, (_i: UserHub, s) =>
      s.storage.sql.exec('SELECT endpoint FROM push_subs ORDER BY endpoint').toArray().map((r) => r.endpoint),
    );
    expect(left).toEqual(['https://push.example.net/live']);
  });
});

/** Alice's hub with one message that waits for a time already past, and what the hub holds. */
async function hubWithMessage() {
  const { a, b, roomId } = await friends();
  const me = a.user.id;
  const id = uuid();
  const put = await hubStub(me).schedulePut(me, { id, roomId, peerId: b.user.id, text: 'later', replyToId: null, sendAt: Date.now() + DAY });
  if (!put.ok) throw new Error(put.reason);
  await runInDurableObject(hubStub(me), (_i, s) => void s.storage.sql.exec('UPDATE scheduled SET send_at = ?1, next_at = ?1', Date.now() - 1000));
  const states = async () => (await hubStub(me).scheduleList(roomId)).map((m) => m.state);
  const sent = async () => (await roomStub(roomId).history(b.user.id, {}))!.length;
  return { me, id, states, sent, hub: () => hubStub(me) };
}

describe('scheduled messages of a restored hub', () => {
  it('afterRestore holds them even when it can not end, and not on a session that is still to be restored', async () => {
    const t = await hubWithMessage();
    await runInDurableObject(t.hub(), (i: UserHub, s) => {
      i.pitr = fakePitr([]);
      addPushSub(s, 'https://push.example.net/x', 'some-session');
    });
    const pre = await t.hub().pitrBefore();
    expect(await t.hub().afterRestore(pre.instance)).toEqual({ ok: false, reason: 'same_instance' });
    expect(await t.states()).toEqual(['waiting']);

    await runInDurableObject(t.hub(), (i: UserHub) => {
      const self = i as unknown as { env: Cloudflare.Env };
      self.env = { ...self.env, DB: dbWithout(/./) };
    });
    expect(await t.hub().afterRestore('an-older-instance')).toEqual({ ok: false, reason: 'failed', detail: 'D1 down' });
    expect(await t.states()).toEqual(['failed']);
  });

  it('a restore that did not finish sends nothing until finish does, and then holds them', async () => {
    restoreRetry.tries = 2;
    restoreRetry.waitMs = 10;
    const t = await hubWithMessage();
    await runInDurableObject(t.hub(), (i: UserHub) => {
      i.pitr = fakePitr([]); // the restart comes later than the route waits
    });
    const res = await restoreCall('apply', { cls: 'hub', name: t.me, bookmark: 'bm-h' });
    expect(res.status).toBe(502);
    const { instance } = (await res.json()) as { instance: string };
    await evictDurableObject(t.hub());

    // The restored hub is awake, with a message that is due.
    expect(await runDurableObjectAlarm(t.hub())).toBe(true);
    expect(await t.sent()).toBe(0);
    expect(await t.states()).toEqual(['waiting']);

    expect((await restoreCall('finish', { cls: 'hub', name: t.me, instance })).status).toBe(200);
    expect(await marks()).toEqual([]);
    expect(await t.states()).toEqual(['failed']);
    expect(await runDurableObjectAlarm(t.hub())).toBe(false);
    expect(await t.sent()).toBe(0);
  });
});

function addPushSub(s: DurableObjectState, endpoint: string, sessionId: string): void {
  s.storage.sql.exec(
    'INSERT INTO push_subs (endpoint, session_id, p256dh, auth, created_at, fails) VALUES (?, ?, ?, ?, 0, 0)',
    endpoint,
    sessionId,
    'p',
    'a',
  );
}

describe('announceRoomReset', () => {
  it('announceRoomReset sends {t:"reset", roomId} to every connected member device', async () => {
    const { a, b, roomId } = await friends();
    const c = await signup('Carol');
    const a1 = await openSocket(a.cookie);
    const a2 = await openSocket(a.cookie);
    const b1 = await openSocket(b.cookie);
    const c1 = await openSocket(c.cookie);
    expect(await announceRoomReset(env, roomId)).toBe(2);
    for (const s of [a1, a2, b1]) expect(await nextOfType(s, 'reset')).toEqual({ t: 'reset', roomId });
    await expect(c1.next()).rejects.toThrow(); // not a member
    for (const s of [a1, a2, b1, c1]) s.ws.close();
  });
});

describe('restore routes', () => {
  it('restore routes: 404 without RESTORE_TOKEN set, 403 with a wrong token or a foreign Origin', async () => {
    const body = { cls: 'room', name: 'drill-auth', at: Date.now() - 1000 };
    for (const path of ['bookmark', 'apply', 'finish', 'drill', 'anything']) {
      expect((await restoreCall(path, body, { envToken: undefined })).status, path).toBe(404);
      expect((await restoreCall(path, body, { envToken: '' })).status, path).toBe(404);
    }
    expect((await restoreCall('bookmark', null, { envToken: undefined, method: 'GET' })).status).toBe(404);

    expect((await restoreCall('bookmark', body, { token: 'wrong' })).status).toBe(403);
    expect((await restoreCall('bookmark', body, { token: `${TOKEN}x` })).status).toBe(403);
    expect((await restoreCall('bookmark', body, { token: null })).status).toBe(403);
    expect((await restoreCall('drill', { name: 'drill-auth', op: 'read' }, { token: 'wrong' })).status).toBe(403);

    const foreign = await restoreCall('bookmark', body, { origin: 'https://evil.example' });
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toEqual({ error: 'forbidden_origin' });
    expect((await restoreCall('bookmark', body, { origin: null })).status).toBe(403);

    // With the right token and Origin it answers.
    const ok = await restoreCall('drill', { name: 'drill-auth', op: 'read' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ markers: [] });
  });

  it('bookmark: `at` must be a finite epoch ms within the last 30 days and not in the future', async () => {
    const name = `drill-${uuid()}`;
    await runInDurableObject(roomStub(name), (i: ChatRoom) => {
      i.pitr = fakePitr([]);
    });
    const now = Date.now();
    for (const at of [now + 60_000, now - 31 * DAY, 'yesterday', null, Number.NaN]) {
      expect((await restoreCall('bookmark', { cls: 'room', name, at })).status, String(at)).toBe(400);
    }
    for (const bad of [{ cls: 'nope', name, at: now - 1000 }, { cls: 'room', name: '', at: now - 1000 }, { cls: 'room', name: 'a b', at: now - 1000 }]) {
      expect((await restoreCall('bookmark', bad)).status).toBe(400);
    }
    const res = await restoreCall('bookmark', { cls: 'room', name, at: now - 1000 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bookmark: `bm@${now - 1000}` });
  });

  it('every call logs one JSON line with op, cls, name and status, never the token or a bookmark', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')));
    const name = `drill-${uuid()}`;
    await runInDurableObject(roomStub(name), (i: ChatRoom) => {
      i.pitr = fakePitr([]);
    });
    await restoreCall('bookmark', { cls: 'room', name, at: Date.now() - 1000 }, { envToken: undefined });
    await restoreCall('bookmark', { cls: 'room', name, at: Date.now() - 1000 }, { token: 'wrong' });
    await restoreCall('bookmark', { cls: 'room', name, at: Date.now() - 1000 });
    await restoreCall('drill', { name, op: 'write', marker: 'A' });

    const restoreLines = lines.filter((l) => l.includes('"event":"restore"'));
    expect(restoreLines.map((l) => JSON.parse(l))).toEqual([
      { event: 'restore', op: 'bookmark', cls: null, name: null, status: 404 },
      { event: 'restore', op: 'bookmark', cls: null, name: null, status: 403 },
      { event: 'restore', op: 'bookmark', cls: 'room', name, status: 200 },
      { event: 'restore', op: 'drill.write', cls: 'room', name, status: 200 },
    ]);
    for (const l of lines) {
      expect(l).not.toContain(TOKEN);
      expect(l).not.toContain('bm@');
    }
  });

  it('drill ops refuse a real room (one with meta.room_id) and names not starting with drill-', async () => {
    const name = `drill-${uuid()}`;
    expect((await restoreCall('drill', { name, op: 'write', marker: 'A' })).status).toBe(200);
    expect((await restoreCall('drill', { name, op: 'write', marker: 'B' })).status).toBe(200);
    expect(await (await restoreCall('drill', { name, op: 'read' })).json()).toEqual({ markers: ['A', 'B'] });
    expect((await restoreCall('drill', { name, op: 'wipe' })).status).toBe(200);
    expect(await (await restoreCall('drill', { name, op: 'read' })).json()).toEqual({ markers: [] });

    // Not a drill name: refused before any object is touched.
    const { roomId } = await friends();
    for (const op of ['write', 'read', 'wipe']) {
      const res = await restoreCall('drill', { name: roomId, op, marker: 'X' });
      expect(res.status, op).toBe(400);
      expect(await res.json()).toEqual({ error: 'not_a_drill_name' });
    }
    // A drill-named object that is a real room (meta.room_id set) is refused too.
    const fake = `drill-${uuid()}`;
    await roomStub(fake).init(fake, [{ userId: 'alice', role: 'owner' }]);
    for (const op of ['write', 'read', 'wipe']) {
      const res = await restoreCall('drill', { name: fake, op, marker: 'X' });
      expect(res.status, op).toBe(409);
      expect(await res.json()).toEqual({ error: 'real_room' });
    }
    expect(await roomStub(fake).summary('alice')).not.toBeNull(); // not wiped

    // The RPCs refuse on their own as well.
    const real = roomStub(roomId);
    expect(await real.drillWrite('X')).toBe('real_room');
    expect(await real.drillRead()).toBe('real_room');
    expect(await real.drillWipe()).toBe('real_room');
    expect((await restoreCall('drill', { name, op: 'write' })).status).toBe(400); // no marker
    expect((await restoreCall('drill', { name, op: 'explode' })).status).toBe(400);
  });

  it('apply on a room: arms, waits for the restarted instance, sets the floor and resets every member device', async () => {
    const { a, b, roomId } = await friends();
    const room = roomStub(roomId);
    for (let i = 1; i <= 5; i++) await room.send(a.user.id, { id: uuid(), text: `m${i}` });
    const sa = await openSocket(a.cookie);
    const sb = await openSocket(b.cookie);
    const log: string[] = [];
    await runInDurableObject(room, (i: ChatRoom, s) => {
      const real = i.pitr;
      // The restart does what PITR would (the room as it was at cursor 3), then really restarts the object.
      i.pitr = fakePitr(log, () => {
        rollBack(s.storage.sql, 3);
        real.restart();
      });
    });

    const res = await restoreCall('apply', { cls: 'room', name: roomId, bookmark: 'bm-3' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ before: 'bm-now', undo: 'undo-of-bm-3', lastCursor: 6, announced: 2 });
    expect(log).toEqual(['arm:bm-3']);
    expect(await nextOfType(sa, 'reset')).toEqual({ t: 'reset', roomId });
    expect(await nextOfType(sb, 'reset')).toEqual({ t: 'reset', roomId });

    // The restarted room: 3 messages, cursors from before the restore reset, the reload cursor does not.
    const fresh = roomStub(roomId);
    expect((await fresh.history(b.user.id, {}))!.map((m) => m.text)).toEqual(['m1', 'm2', 'm3']);
    expect(await fresh.eventsSince(b.user.id, 5)).toEqual({ reset: true });
    expect(await fresh.eventsSince(b.user.id, 6)).toEqual({ reset: false, events: [] });
    sa.ws.send(JSON.stringify({ t: 'send', roomId, id: uuid(), text: 'after' }));
    expect(await nextOfType(sb, 'events')).toMatchObject({ events: [{ cursor: 7, message: { text: 'after' } }] });
    sa.ws.close();
    sb.ws.close();
  });

  it('apply on a hub: closes its sockets with 1012 and answers once the restarted hub does', async () => {
    const { a } = await friends();
    const s1 = await openSocket(a.cookie);
    const hub = hubStub(a.user.id);
    await runInDurableObject(hub, (i: UserHub) => {
      const real = i.pitr;
      i.pitr = fakePitr([], () => real.restart());
    });
    const res = await restoreCall('apply', { cls: 'hub', name: a.user.id, bookmark: 'bm-h' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ before: 'bm-now', undo: 'undo-of-bm-h' });
    expect((await s1.closed).code).toBe(1012);
    // Devices reconnect to the restarted hub.
    const s2 = await openSocket(a.cookie);
    s2.ws.close();
  });

  it('apply that never sees the restarted object answers 502 with before, undo and what finish needs; finish waits for the restart', async () => {
    restoreRetry.tries = 3;
    restoreRetry.waitMs = 10;
    const name = `drill-${uuid()}`;
    const stub = roomStub(name);
    await runInDurableObject(stub, (i: ChatRoom) => {
      i.pitr = fakePitr([]); // restart does nothing: the same instance keeps answering
    });
    const res = await restoreCall('apply', { cls: 'room', name, bookmark: 'bm-x' });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { instance: string; lastCursor: number };
    expect(body).toEqual({
      error: 'after_restore_failed',
      before: 'bm-now',
      undo: 'undo-of-bm-x',
      instance: expect.any(String),
      lastCursor: 0,
      detail: 'the armed session still answers',
    });

    // finish is refused while the armed session still answers...
    const finish = { cls: 'room', name, instance: body.instance, lastCursor: body.lastCursor };
    const early = await restoreCall('finish', finish);
    expect(early.status).toBe(502);
    expect(await early.json()).toEqual({ error: 'after_restore_failed', instance: body.instance, lastCursor: 0, detail: 'the armed session still answers' });
    // ...and completes once the object has restarted (as the armed restore makes it).
    await runInDurableObject(stub, (_i, s) => {
      setTimeout(() => s.abort('test restart'), 10);
    });
    restoreRetry.tries = 20;
    const done = await restoreCall('finish', finish);
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ lastCursor: 1, announced: 0 });
    const meta = await runInDurableObject(roomStub(name), (_i, s) =>
      Object.fromEntries(s.storage.sql.exec("SELECT key, value FROM meta WHERE key IN ('reset_floor', 'next_cursor')").toArray().map((r) => [r.key, r.value])),
    );
    expect(meta).toEqual({ reset_floor: '0', next_cursor: '2' });
    // Writes work again on the restarted object.
    expect(await (await restoreCall('drill', { name, op: 'write', marker: 'C' })).json()).toEqual({ ok: true });
  });

  it('finish checks its body and its target', async () => {
    const name = `drill-${uuid()}`;
    expect((await restoreCall('finish', { cls: 'room', name, lastCursor: 3 })).status).toBe(400); // no instance
    expect((await restoreCall('finish', { cls: 'room', name, instance: uuid() })).status).toBe(400); // room: no lastCursor
    expect((await restoreCall('finish', { cls: 'room', name, instance: uuid(), lastCursor: -1 })).status).toBe(400);
    expect((await restoreCall('finish', { cls: 'room', name, instance: 'a b', lastCursor: 1 })).status).toBe(400);
    const missing = await restoreCall('finish', { cls: 'hub', name: uuid(), instance: uuid() });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'not_found' });
  });

  it('a hub afterRestore whose D1 read fails ends in a 502 with what finish needs', async () => {
    restoreRetry.tries = 3;
    restoreRetry.waitMs = 10;
    const { a } = await friends();
    const hub = hubStub(a.user.id);
    const failingDb = {
      prepare: () => {
        throw new Error('D1 down');
      },
    } as unknown as D1Database;
    let armedInstance = '';
    await runInDurableObject(hub, (i: UserHub, s) => {
      s.storage.kv.put('userId', a.user.id);
      addPushSub(s, 'https://push.example.net/x', 'some-session');
      armedInstance = i.instance;
      // As if restarted: a new session (new id, nothing armed) whose D1 is down.
      i.pitr = fakePitr([], () => {
        const self = i as unknown as { instance: string; env: Cloudflare.Env; restoreArm: ArmedRestore<unknown> };
        self.instance = uuid();
        self.restoreArm = new ArmedRestore();
        self.env = { ...self.env, DB: failingDb };
      });
    });
    const res = await restoreCall('apply', { cls: 'hub', name: a.user.id, bookmark: 'bm-h' });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'after_restore_failed', before: 'bm-now', undo: 'undo-of-bm-h', instance: armedInstance, detail: 'D1 down' });
  });

  it('apply: a bookmark the object rejects is restore_failed with nothing armed', async () => {
    const name = `drill-${uuid()}`;
    await runInDurableObject(roomStub(name), (i: ChatRoom) => {
      i.pitr = {
        ...fakePitr([]),
        armRestore: async () => {
          throw new Error('bad bookmark');
        },
      };
    });
    const res = await restoreCall('apply', { cls: 'room', name, bookmark: 'not-a-bookmark' });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'restore_failed', before: 'bm-now', detail: 'bad bookmark' });
    expect(await (await restoreCall('drill', { name, op: 'write', marker: 'A' })).json()).toEqual({ ok: true }); // writable
  });

  it('apply on an object already armed with another bookmark answers 409 with that restore\'s finish data', async () => {
    restoreRetry.tries = 2;
    restoreRetry.waitMs = 10;
    const name = `drill-${uuid()}`;
    const stub = roomStub(name);
    await runInDurableObject(stub, (i: ChatRoom) => {
      i.pitr = fakePitr([]);
    });
    const pre = await stub.pitrBefore();
    await stub.pitrRestore('bm-1', pre.instance);
    const res = await restoreCall('apply', { cls: 'room', name, bookmark: 'bm-2' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'already_armed', before: 'bm-now', undo: 'undo-of-bm-1', instance: pre.instance, lastCursor: 0 });
    // Drill writes are refused while armed; reads still answer.
    expect(await (await restoreCall('drill', { name, op: 'write', marker: 'X' })).json()).toEqual({ error: 'restoring' });
    expect((await restoreCall('drill', { name, op: 'wipe' })).status).toBe(409);
    expect(await (await restoreCall('drill', { name, op: 'read' })).json()).toEqual({ markers: [] });
  });

  it('a lost arming answer is asked again: the armed session answers the same result', async () => {
    let calls = 0;
    const stub = {
      isTarget: async () => true,
      pitrBefore: async () => ({ instance: 'i-1', before: 'bm-now', lastCursor: 5 }),
      pitrRestore: async () => {
        calls++;
        if (calls === 1) throw new Error('reply lost');
        return { ok: true, undo: 'u-1', instance: 'i-1', lastCursor: 5 };
      },
      afterRestore: async () => ({ ok: true, lastCursor: 6 }),
    };
    const res = await restoreCall('apply', { cls: 'room', name: uuid(), bookmark: 'bm-1' }, { bindings: { CHAT_ROOM: fakeRooms(stub) } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ before: 'bm-now', undo: 'u-1', lastCursor: 6, announced: 0 });
    expect(calls).toBe(2);
  });

  it('a lost arming answer and then a restarted object: state unknown, the route finishes with the safe values itself', async () => {
    let calls = 0;
    const after: [number, string][] = [];
    const stub = {
      isTarget: async () => true,
      pitrBefore: async () => ({ instance: 'i-1', before: 'bm-now', lastCursor: 5 }),
      pitrRestore: async () => {
        calls++;
        if (calls === 1) throw new Error('reply lost');
        return { ok: false, reason: 'restarted' };
      },
      afterRestore: async (lastCursor: number, instance: string) => {
        after.push([lastCursor, instance]);
        return { ok: true, lastCursor: lastCursor + 1 };
      },
    };
    const res = await restoreCall('apply', { cls: 'room', name: uuid(), bookmark: 'bm-1' }, { bindings: { CHAT_ROOM: fakeRooms(stub) } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ before: 'bm-now', restored: 'unknown', lastCursor: 1006, announced: 0, detail: 'reply lost' });
    expect(after).toEqual([[1005, 'i-1']]);
  });

  it('state unknown and finishing fails too: 502 restore_state_unknown with finished: false and the safe finish data', async () => {
    restoreRetry.tries = 2;
    restoreRetry.waitMs = 10;
    const stub = {
      isTarget: async () => true,
      pitrBefore: async () => ({ instance: 'i-1', before: 'bm-now', lastCursor: 5 }),
      pitrRestore: async () => {
        throw new Error('reply lost');
      },
      afterRestore: async () => ({ ok: false }),
    };
    const res = await restoreCall('apply', { cls: 'room', name: uuid(), bookmark: 'bm-1' }, { bindings: { CHAT_ROOM: fakeRooms(stub) } });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      error: 'restore_state_unknown',
      before: 'bm-now',
      instance: 'i-1',
      lastCursor: 1005,
      finished: false,
      detail: 'reply lost',
      finishDetail: 'the armed session still answers',
    });
  });

  it('armed but its answer incomplete: apply finishes with the safe values and answers the undo', async () => {
    const after: [number, string][] = [];
    const stub = {
      isTarget: async () => true,
      pitrBefore: async () => ({ instance: 'i-1', before: 'bm-now', lastCursor: 5 }),
      pitrRestore: async () => ({ ok: false, reason: 'armed_incomplete', undo: 'u-1', detail: 'no such table: meta' }),
      afterRestore: async (lastCursor: number, instance: string) => {
        after.push([lastCursor, instance]);
        return { ok: true, lastCursor: lastCursor + 1 };
      },
    };
    const res = await restoreCall('apply', { cls: 'room', name: uuid(), bookmark: 'bm-1' }, { bindings: { CHAT_ROOM: fakeRooms(stub) } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ before: 'bm-now', undo: 'u-1', lastCursor: 1006, announced: 0 });
    expect(after).toEqual([[1005, 'i-1']]);
  });

  it('finish asks again when the target check throws (the object is restarting)', async () => {
    let checks = 0;
    const stub = {
      isTarget: async () => {
        checks++;
        if (checks === 1) throw new Error('object reset');
        return true;
      },
      afterRestore: async (lastCursor: number) => ({ ok: true, lastCursor: lastCursor + 1 }),
    };
    restoreRetry.waitMs = 10;
    const res = await restoreCall('finish', { cls: 'room', name: uuid(), instance: uuid(), lastCursor: 7 }, { bindings: { CHAT_ROOM: fakeRooms(stub) } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ lastCursor: 8, announced: 0 });
    expect(checks).toBe(2);
    // A check that keeps throwing is the same retryable answer as a waiting afterRestore, never a 500.
    restoreRetry.tries = 2;
    const broken = { isTarget: async () => Promise.reject(new Error('object reset')) };
    const res2 = await restoreCall('finish', { cls: 'room', name: uuid(), instance: uuid(), lastCursor: 7 }, { bindings: { CHAT_ROOM: fakeRooms(broken) } });
    expect(res2.status).toBe(502);
    expect(await res2.json()).toMatchObject({ error: 'after_restore_failed', lastCursor: 7, detail: 'object reset' });
  });

  it('afterRestore refuses on a session with an armed restore: finish with a wrong instance waits, writes no floor', async () => {
    restoreRetry.tries = 3;
    restoreRetry.waitMs = 10;
    const name = `drill-${uuid()}`;
    const stub = roomStub(name);
    await runInDurableObject(stub, (i: ChatRoom) => {
      i.pitr = fakePitr([]); // armed, and never restarts
    });
    const pre = await stub.pitrBefore();
    await stub.pitrRestore('bm-1', pre.instance);
    expect(await stub.afterRestore(9, 'some-other-instance')).toEqual({ ok: false });
    const res = await restoreCall('finish', { cls: 'room', name, instance: uuid(), lastCursor: 9 });
    expect(res.status).toBe(502);
    const floor = await runInDurableObject(stub, (_i, s) => s.storage.sql.exec("SELECT value FROM meta WHERE key = 'reset_floor'").toArray());
    expect(floor).toEqual([]);

    // The hub too.
    const { a } = await friends();
    const hub = hubStub(a.user.id);
    await runInDurableObject(hub, (i: UserHub) => {
      i.pitr = fakePitr([]);
    });
    const hpre = await hub.pitrBefore();
    await hub.pitrRestore('bm-h', hpre.instance);
    expect(await hub.afterRestore('some-other-instance')).toEqual({ ok: false, reason: 'armed' });
  });

  it('an object that restarted between before and arming armed nothing: 409 restarted_before_arming', async () => {
    const stub = {
      isTarget: async () => true,
      pitrBefore: async () => ({ instance: 'i-1', before: 'bm-now', lastCursor: 5 }),
      pitrRestore: async () => ({ ok: false, reason: 'restarted' }),
    };
    const res = await restoreCall('apply', { cls: 'room', name: uuid(), bookmark: 'bm-1' }, { bindings: { CHAT_ROOM: fakeRooms(stub) } });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'restarted_before_arming', before: 'bm-now' });
  });

  /** A hub whose arming records the marks it finds, and then does `arm`. */
  async function markedHub(arm: () => Promise<string>, restart: 'real' | 'never' = 'never') {
    const { cookie, user } = await signup('Alice');
    const name = user.id;
    await openSocket(cookie).then((s) => s.ws.close()); // the hub learns its user id
    const atArming: string[][] = [];
    await runInDurableObject(hubStub(name), (i: UserHub) => {
      const real = i.pitr;
      i.pitr = {
        ...fakePitr([], () => restart === 'real' && real.restart()),
        armRestore: async () => {
          atArming.push(await marks());
          return arm();
        },
      };
    });
    const apply = (bindings: Partial<Cloudflare.Env> = {}) => restoreCall('apply', { cls: 'hub', name, bookmark: 'bm-h' }, { bindings });
    return { name, key: restoringKey(name), atArming, apply };
  }
  const refuse = async (): Promise<never> => {
    throw new Error('bad bookmark');
  };

  it('the restore route marks a hub before arming and unmarks it when done', async () => {
    const done = await markedHub(async () => 'undo', 'real');
    expect((await done.apply()).status).toBe(200);
    expect(done.atArming).toEqual([[done.key]]);
    expect(await marks()).toEqual([]);

    // Refused: nothing was armed.
    const refused = await markedHub(refuse);
    const res = await refused.apply();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'restore_failed', before: 'bm-now', detail: 'bad bookmark' });
    expect(refused.atArming).toEqual([[refused.key]]);
    expect(await marks()).toEqual([]);

    // Not finished: the mark stays, until `finish` is.
    restoreRetry.tries = 2;
    restoreRetry.waitMs = 10;
    const late = await markedHub(async () => 'undo');
    const unfinished = await late.apply();
    expect(unfinished.status).toBe(502);
    const { instance } = (await unfinished.json()) as { instance: string };
    expect(await marks()).toEqual([late.key]);
    expect((await restoreCall('finish', { cls: 'hub', name: late.name, instance })).status).toBe(502);
    expect(await marks()).toEqual([late.key]);
    await evictDurableObject(hubStub(late.name));
    expect((await restoreCall('finish', { cls: 'hub', name: late.name, instance })).status).toBe(200);
    expect(await marks()).toEqual([]);
  });

  it('a hub that restarted before arming is unmarked, one armed with another bookmark is not', async () => {
    const name = uuid();
    const hub = { isTarget: async () => true, pitrBefore: async () => ({ instance: 'i-1', before: 'bm-now' }) };
    const apply = (answer: unknown) =>
      restoreCall('apply', { cls: 'hub', name, bookmark: 'bm-1' }, { bindings: { USER_HUB: fakeHubs({ ...hub, pitrRestore: async () => answer }) } });
    const restarted = await apply({ ok: false, reason: 'restarted' });
    expect(restarted.status).toBe(409);
    expect(await restarted.json()).toEqual({ error: 'restarted_before_arming', before: 'bm-now' });
    expect(await marks()).toEqual([]);
    expect((await apply({ ok: false, reason: 'other_bookmark', armed: { undo: 'u-0', instance: 'i-1' } })).status).toBe(409);
    expect(await marks()).toEqual([restoringKey(name)]);
  });

  it('a lost arming answer: the mark goes when the route finishes by itself, and stays when it can not', async () => {
    restoreRetry.tries = 2;
    restoreRetry.waitMs = 10;
    const name = uuid();
    const apply = (after: unknown) => {
      const hub = {
        isTarget: async () => true,
        pitrBefore: async () => ({ instance: 'i-1', before: 'bm-now' }),
        pitrRestore: async () => {
          throw new Error('reply lost');
        },
        afterRestore: async () => after,
      };
      return restoreCall('apply', { cls: 'hub', name, bookmark: 'bm-1' }, { bindings: { USER_HUB: fakeHubs(hub) } });
    };
    expect(await (await apply({ ok: true })).json()).toEqual({ before: 'bm-now', restored: 'unknown', detail: 'reply lost' });
    expect(await marks()).toEqual([]);
    expect((await apply({ ok: false, reason: 'same_instance' })).status).toBe(502);
    expect(await marks()).toEqual([restoringKey(name)]);
  });

  it('a refused apply leaves the mark of a restore that is not finished', async () => {
    const t = await markedHub(refuse);
    await env.DB.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').bind(t.key, '1').run();
    const res = await t.apply();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'restore_failed', before: 'bm-now', detail: 'bad bookmark', marked: true });
    expect(await marks()).toEqual([t.key]);
  });

  it('the mark can not be written: nothing is armed', async () => {
    const t = await markedHub(async () => 'undo', 'real');
    const res = await t.apply({ DB: dbWithout(/INSERT/) });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'before_failed', before: 'bm-now', detail: 'D1 down' });
    expect(t.atArming).toEqual([]);
    expect(await marks()).toEqual([]);
  });

  it('a mark that can not be taken away is told, never a 200', async () => {
    const DB = dbWithout(/DELETE/);
    const refused = await markedHub(refuse);
    const res = await refused.apply({ DB });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'restore_failed', before: 'bm-now', detail: 'bad bookmark', marked: true });
    const body = { cls: 'hub', name: refused.name, instance: uuid() };
    const unfinished = await restoreCall('finish', body, { bindings: { DB } });
    expect(unfinished.status).toBe(502);
    expect(await unfinished.json()).toEqual({ error: 'after_restore_failed', instance: body.instance, detail: 'D1 down' });
    expect(await marks()).toEqual([refused.key]);
    expect((await restoreCall('finish', body)).status).toBe(200);
    expect(await marks()).toEqual([]);
  });

  it('finish on a hub restored to before it had a user is a 404, and unmarks it', async () => {
    const name = uuid();
    await env.DB.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').bind(restoringKey(name), '1').run();
    const body = { cls: 'hub', name, instance: uuid() };
    expect((await restoreCall('finish', body, { bindings: { DB: dbWithout(/DELETE/) } })).status).toBe(502);
    expect(await marks()).toEqual([restoringKey(name)]);
    expect((await restoreCall('finish', body)).status).toBe(404);
    expect(await marks()).toEqual([]);
  });

  it("a room's restore writes no mark", async () => {
    const roomId = uuid();
    await env.DB.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').bind(restoringKey(roomId), '1').run();
    const atArming: string[][] = [];
    const stub = {
      isTarget: async () => true,
      pitrBefore: async () => ({ instance: 'i-1', before: 'bm-now', lastCursor: 5 }),
      pitrRestore: async () => {
        atArming.push(await marks());
        return { ok: true, undo: 'u-1', instance: 'i-1', lastCursor: 5 };
      },
      afterRestore: async () => ({ ok: true, lastCursor: 6 }),
    };
    const bindings = { CHAT_ROOM: fakeRooms(stub), DB: dbWithout(/app_state/) };
    expect((await restoreCall('apply', { cls: 'room', name: roomId, bookmark: 'bm-1' }, { bindings })).status).toBe(200);
    expect((await restoreCall('finish', { cls: 'room', name: roomId, instance: 'i-1', lastCursor: 5 }, { bindings })).status).toBe(200);
    expect(atArming).toEqual([[restoringKey(roomId)]]);
    expect(await marks()).toEqual([restoringKey(roomId)]);
  });

  it('bookmark, apply and finish answer 404 for a room or hub that is not there', async () => {
    const { a, roomId } = await friends();
    await openSocket(a.cookie).then((s) => s.ws.close()); // the hub learns its user id
    const at = Date.now() - 1000;
    const nowhere = uuid();
    const calls: [string, Record<string, unknown>][] = [
      ['bookmark', { cls: 'room', name: nowhere, at }],
      ['apply', { cls: 'room', name: nowhere, bookmark: 'bm' }],
      ['finish', { cls: 'room', name: nowhere, instance: uuid(), lastCursor: 1 }],
      ['bookmark', { cls: 'room', name: a.user.id, at }], // a user id passed as a room
      ['bookmark', { cls: 'hub', name: nowhere, at }],
      ['apply', { cls: 'hub', name: nowhere, bookmark: 'bm' }],
      ['bookmark', { cls: 'hub', name: roomId, at }], // a room id passed as a hub
    ];
    for (const [path, body] of calls) {
      const res = await restoreCall(path, body);
      expect(res.status, `${path} ${JSON.stringify(body)}`).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
    // The real ones answer.
    await runInDurableObject(roomStub(roomId), (i: ChatRoom) => {
      i.pitr = fakePitr([]);
    });
    await runInDurableObject(hubStub(a.user.id), (i: UserHub) => {
      i.pitr = fakePitr([]);
    });
    expect(await (await restoreCall('bookmark', { cls: 'room', name: roomId, at })).json()).toEqual({ bookmark: `bm@${at}` });
    expect(await (await restoreCall('bookmark', { cls: 'hub', name: a.user.id, at })).json()).toEqual({ bookmark: `bm@${at}` });
  });

  it('malformed JSON bodies are 400 on every op', async () => {
    for (const path of ['bookmark', 'apply', 'finish', 'drill']) {
      for (const raw of ['{not json', '[]', '"x"', 'null', '']) {
        const res = await restoreCall(path, null, { raw });
        expect(res.status, `${path} ${raw}`).toBe(400);
        expect(await res.json()).toEqual({ error: 'invalid_body' });
      }
    }
    const name = `drill-${uuid()}`;
    expect((await restoreCall('apply', { cls: 'room', name })).status).toBe(400);
    expect((await restoreCall('apply', { cls: 'room', name, bookmark: 42 })).status).toBe(400);
    expect((await restoreCall('apply', { cls: 'room', name, bookmark: 'x'.repeat(1025) })).status).toBe(400);
  });
});
