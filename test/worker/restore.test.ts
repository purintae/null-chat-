import { createExecutionContext, env, runInDurableObject, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoomSummary, ServerMsg } from '../../src/shared/protocol';
import type { ChatRoom } from '../../src/worker/do/chatroom';
import type { Pitr } from '../../src/worker/do/pitr';
import type { UserHub } from '../../src/worker/do/userhub';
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

/** A stand-in for the storage PITR calls; `restart` defaults to doing nothing. */
function fakePitr(log: string[], restart: () => void = () => log.push('restart')): Pitr {
  return {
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
    ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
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
});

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
    expect((await stub.history('bob', {})).map((m) => m.text)).toEqual(['m1', 'm2', 'm3', 'after']);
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

    // A late afterRestore with an older L_pre never lowers the floor or the next cursor.
    expect(await stub.afterRestore(5, 'stale-old')).toEqual({ ok: true, lastCursor: handedOut + 2 });
    expect(await stub.eventsSince('bob', 8)).toEqual({ reset: true });
  });

  it('a room that was never restored has no floor: cursor 0 and older cursors replay as before', async () => {
    const stub = await newRoom('alice', 'bob');
    await stub.send('alice', { id: uuid(), text: 'x' });
    const r = await stub.eventsSince('bob', 0);
    expect(r.reset).toBe(false);
  });
});

describe('ChatRoom PITR RPCs', () => {
  it('pitrRestore freezes writes, arms, returns { undo, instance, lastCursor }, then restarts', async () => {
    const stub = await newRoom('alice', 'bob');
    const first = await stub.send('alice', { id: uuid(), text: 'kept' });
    if (!first.ok) throw new Error('send failed');
    const log: string[] = [];
    await runInDurableObject(stub, (i: ChatRoom) => {
      i.pitr = fakePitr(log);
    });

    expect(await stub.pitrBookmark(1234)).toBe('bm@1234');
    const armed = await stub.pitrRestore('bm-0');
    expect(armed).toEqual({ undo: 'undo-of-bm-0', instance: expect.any(String), lastCursor: 1 });
    expect(log).toEqual(['bookmark:1234', 'arm:bm-0', 'restart']);

    // Frozen until the abort: nothing is acked and then rolled back.
    expect(await stub.send('alice', { id: uuid(), text: 'lost' })).toEqual({ ok: false, reason: 'invalid' });
    expect(await stub.edit('alice', (await stub.history('alice', {}))[0]!.id, 'edited')).toMatchObject({ ok: false });
    expect(await stub.unsend('alice', (await stub.history('alice', {}))[0]!.id)).toMatchObject({ ok: false });
    await stub.mark('bob', 'read', 1);
    expect(await rejection(stub, (i) => i.setCanSend('bob', false))).toBe(true);
    expect(await rejection(stub, (i) => i.init('x', []))).toBe(true);
    expect(await rejection(stub, (i) => i.pitrRestore('bm-1'))).toBe(true); // armed once only
    expect((await stub.summary('bob'))!.lastCursor).toBe(1);
    expect((await stub.history('bob', {})).map((m) => m.text)).toEqual(['kept']);

    // The same instance refuses afterRestore; a restarted one accepts.
    expect(await stub.afterRestore(1, armed.instance)).toEqual({ ok: false });
  });

  it('pitrRestore that fails to arm leaves the room writable', async () => {
    const stub = await newRoom('alice', 'bob');
    await runInDurableObject(stub, (i: ChatRoom) => {
      i.pitr = {
        ...fakePitr([]),
        armRestore: async () => {
          throw new Error('bad bookmark');
        },
      };
    });
    expect(await rejection(stub, (i) => i.pitrRestore('nope'))).toBe(true);
    expect(await stub.send('alice', { id: uuid(), text: 'still fine' })).toMatchObject({ ok: true });
  });
});

describe('UserHub PITR RPCs', () => {
  it('pitrRestore closes every socket with 1012 and returns { undo, instance }; afterRestore refuses the same instance', async () => {
    const { a } = await friends();
    const s1 = await openSocket(a.cookie);
    const s2 = await openSocket(a.cookie);
    const hub = hubStub(a.user.id);
    const log: string[] = [];
    await runInDurableObject(hub, (i: UserHub) => {
      i.pitr = fakePitr(log);
    });
    const armed = await hub.pitrRestore('bm-h');
    expect(armed).toEqual({ undo: 'undo-of-bm-h', instance: expect.any(String) });
    expect((await s1.closed).code).toBe(1012);
    expect((await s2.closed).code).toBe(1012);
    expect(log).toEqual(['arm:bm-h', 'restart']);
    expect(await hub.afterRestore(armed.instance)).toBe(false);
  });

  it('afterRestore drops push subscriptions of sessions D1 no longer has live (revocation follows D1)', async () => {
    const { a } = await friends();
    const live = await env.DB.prepare('SELECT id FROM sessions WHERE user_id = ?').bind(a.user.id).first<{ id: string }>();
    const hub = hubStub(a.user.id);
    const keys = { p256dh: 'p', auth: 'a' };
    await runInDurableObject(hub, (_i: UserHub, s) => {
      s.storage.kv.put('userId', a.user.id);
      const add = (endpoint: string, sessionId: string): void => {
        s.storage.sql.exec(
          'INSERT INTO push_subs (endpoint, session_id, p256dh, auth, created_at, fails) VALUES (?, ?, ?, ?, 0, 0)',
          endpoint,
          sessionId,
          keys.p256dh,
          keys.auth,
        );
      };
      add('https://push.example.net/live', live!.id);
      add('https://push.example.net/revoked', 'a-session-revoked-after-the-bookmark');
    });
    expect(await hub.afterRestore('an-older-instance')).toBe(true);
    const left = await runInDurableObject(hub, (_i: UserHub, s) =>
      s.storage.sql.exec('SELECT endpoint FROM push_subs ORDER BY endpoint').toArray().map((r) => r.endpoint),
    );
    expect(left).toEqual(['https://push.example.net/live']);
  });
});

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
    for (const path of ['bookmark', 'apply', 'drill', 'anything']) {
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
    expect(await real.drillWrite('X')).toBe(false);
    expect(await real.drillRead()).toBeNull();
    expect(await real.drillWipe()).toBe(false);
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
    expect(await res.json()).toEqual({ undo: 'undo-of-bm-3', lastCursor: 6, announced: 2 });
    expect(log).toEqual(['arm:bm-3']);
    expect(await nextOfType(sa, 'reset')).toEqual({ t: 'reset', roomId });
    expect(await nextOfType(sb, 'reset')).toEqual({ t: 'reset', roomId });

    // The restarted room: 3 messages, cursors from before the restore reset, the reload cursor does not.
    const fresh = roomStub(roomId);
    expect((await fresh.history(b.user.id, {})).map((m) => m.text)).toEqual(['m1', 'm2', 'm3']);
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
    expect(await res.json()).toEqual({ undo: 'undo-of-bm-h' });
    expect((await s1.closed).code).toBe(1012);
    // Devices reconnect to the restarted hub.
    const s2 = await openSocket(a.cookie);
    s2.ws.close();
  });

  it('apply that never sees a restarted instance fails but still returns the undo bookmark', async () => {
    restoreRetry.tries = 3;
    restoreRetry.waitMs = 10;
    const name = `drill-${uuid()}`;
    await runInDurableObject(roomStub(name), (i: ChatRoom) => {
      i.pitr = fakePitr([]); // restart does nothing: the same instance keeps answering
    });
    const res = await restoreCall('apply', { cls: 'room', name, bookmark: 'bm-x' });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'after_restore_failed', undo: 'undo-of-bm-x' });
  });

  it('apply refuses a bad body and reports a bookmark the object rejects', async () => {
    const name = `drill-${uuid()}`;
    expect((await restoreCall('apply', { cls: 'room', name })).status).toBe(400);
    expect((await restoreCall('apply', { cls: 'room', name, bookmark: 42 })).status).toBe(400);
    expect((await restoreCall('apply', { cls: 'room', name, bookmark: 'x'.repeat(1025) })).status).toBe(400);
    // The object's own refusal is covered in-process above ("fails to arm"); here only the route's answer,
    // through a namespace whose pitrRestore rejects (an RPC that throws prints an uncaught-exception line).
    const rejecting = {
      idFromName: (n: string) => env.CHAT_ROOM.idFromName(n),
      get: () => ({
        pitrRestore: async () => {
          throw new Error('bad bookmark');
        },
      }),
    } as unknown as Cloudflare.Env['CHAT_ROOM'];
    const res = await restoreCall('apply', { cls: 'room', name, bookmark: 'not-a-bookmark' }, { bindings: { CHAT_ROOM: rejecting } });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'restore_failed' });
  });
});
