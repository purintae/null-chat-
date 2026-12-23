import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { ChatRoom } from '../../src/worker/do/chatroom';
import type { RoomEvent, ServerMsg } from '../../src/shared/protocol';
import { openSocket, post, signup, type TestSocket } from './helpers';

const uuid = (): string => crypto.randomUUID();
const room = (roomId: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));

async function newRoom(...users: string[]): Promise<ReturnType<typeof room>> {
  const roomId = uuid();
  const stub = room(roomId);
  await stub.init(
    roomId,
    users.map((userId) => ({ userId, role: 'member' as const })),
  );
  return stub;
}

/** Calls a method in-process so the expected throw does not surface as an uncaught RPC error. */
async function rejection(stub: ReturnType<typeof room>, call: (i: ChatRoom) => Promise<unknown>): Promise<boolean> {
  return runInDurableObject(stub, async (instance: ChatRoom) => {
    try {
      await call(instance);
      return false;
    } catch {
      return true;
    }
  });
}

async function eventCount(stub: ReturnType<typeof room>): Promise<number> {
  return runInDurableObject(stub, (_i, s) => (s.storage.sql.exec('SELECT COUNT(*) AS n FROM events').one() as { n: number }).n);
}

async function nextOfType(s: TestSocket, t: ServerMsg['t']): Promise<ServerMsg> {
  for (let i = 0; i < 10; i++) {
    const m = await s.next();
    if (m.t === t) return m;
  }
  throw new Error(`no ${t}`);
}

describe('ChatRoom.eventsSince', () => {
  it('device that was offline gets edits and unsends since its cursor (no stale text)', async () => {
    const stub = await newRoom('alice', 'bob');
    const ids = [uuid(), uuid(), uuid()];
    const first = await stub.send('alice', { id: ids[0]!, text: 'one' });
    if (!first.ok) throw new Error('send failed');
    const bobCursor = first.seq; // B has seen everything up to here
    await stub.send('alice', { id: ids[1]!, text: 'secret two' });
    await stub.send('alice', { id: ids[2]!, text: 'three' });
    await stub.edit('alice', ids[0]!, 'one edited');
    await stub.unsend('alice', ids[1]!);

    const r = await stub.eventsSince('bob', bobCursor);
    if (r.reset) throw new Error('unexpected reset');
    expect(r.events.map((e) => e.kind)).toEqual([
      'message.created',
      'message.created',
      'message.edited',
      'message.deleted',
    ]);
    expect(r.events.map((e) => e.cursor)).toEqual([2, 3, 4, 5]);
    const edited = r.events.find((e) => e.kind === 'message.edited');
    expect(edited).toMatchObject({ id: ids[0], text: 'one edited' });
    expect(r.events.find((e) => e.kind === 'message.deleted')).toMatchObject({ id: ids[1] });
    expect(JSON.stringify(r.events)).not.toContain('secret two');
  });

  it('gap over 500 events returns reset; exactly 500 does not', async () => {
    const stub = await newRoom('alice', 'bob');
    await runInDurableObject(stub, (_i, s) => {
      const sql = s.storage.sql;
      for (let c = 1; c <= 501; c++) {
        sql.exec(
          'INSERT INTO events (cursor, kind, payload) VALUES (?, ?, ?)',
          c,
          'member.read',
          JSON.stringify({ cursor: c, kind: 'member.read', userId: 'alice', seq: 0 }),
        );
      }
      sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('next_cursor', '502')");
    });
    expect(await stub.eventsSince('bob', 0)).toEqual({ reset: true });
    const ok = await stub.eventsSince('bob', 1);
    if (ok.reset) throw new Error('unexpected reset');
    expect(ok.events).toHaveLength(500);
    expect(ok.events[0]!.cursor).toBe(2);
  });

  it('eventsSince with a cursor ahead of the room returns reset', async () => {
    const stub = await newRoom('alice', 'bob');
    await stub.send('alice', { id: uuid(), text: 'x' });
    // The room holds cursor 1: a device at 2 or 99 saw events this room no longer has (e.g. after a restore).
    expect(await stub.eventsSince('bob', 2)).toEqual({ reset: true });
    expect(await stub.eventsSince('bob', 99)).toEqual({ reset: true });
    expect(await stub.eventsSince('bob', 1)).toEqual({ reset: false, events: [] });
    // Membership is still checked first.
    expect(await rejection(stub, (i) => i.eventsSince('mallory', 99))).toBe(true);
  });
});

describe('ChatRoom.history', () => {
  async function seeded(n: number): Promise<ReturnType<typeof room>> {
    const stub = await newRoom('alice', 'bob');
    for (let i = 1; i <= n; i++) await stub.send('alice', { id: uuid(), text: `m${i}` });
    return stub;
  }

  it('returns the latest page ascending, and before/around pages', async () => {
    const stub = await seeded(12);
    const seqs = (ms: { seq: number }[] | null): number[] => ms!.map((m) => m.seq);
    expect(seqs(await stub.history('bob', { limit: 5 }))).toEqual([8, 9, 10, 11, 12]);
    expect(seqs(await stub.history('bob', { before: 8, limit: 5 }))).toEqual([3, 4, 5, 6, 7]);
    expect(seqs(await stub.history('bob', { before: 3, limit: 5 }))).toEqual([1, 2]);
    expect(seqs(await stub.history('bob', { around: 6, limit: 5 }))).toEqual([4, 5, 6, 7, 8]);
    expect(seqs(await stub.history('bob', { around: 1, limit: 6 }))).toEqual([1, 2, 3]);
  });

  it('limit defaults to 50 and is capped at 100; non-member throws', async () => {
    const stub = await seeded(3);
    expect(await stub.history('bob', {})).toHaveLength(3);
    await runInDurableObject(stub, (_i, s) => {
      for (let i = 4; i <= 130; i++) {
        s.storage.sql.exec(
          "INSERT INTO messages (id, seq, sender_id, type, text, entities, attachment_ids, flags, created_at) VALUES (?, ?, 'alice', 'text', 'x', '[]', '[]', 0, 1)",
          uuid(),
          i,
        );
      }
    });
    expect(await stub.history('bob', {})).toHaveLength(50);
    expect(await stub.history('bob', { limit: 1000 })).toHaveLength(100);
    expect(await stub.history('bob', { limit: 0 })).toHaveLength(1);
    expect(await rejection(stub, (i) => i.history('mallory', {}))).toBe(true);
  });
});

describe('ChatRoom.history from, aroundId and lookup', () => {
  /** `n` messages with a read mark after each, so seqs have gaps as they do in a used room. */
  async function gapped(n: number) {
    const stub = await newRoom('alice', 'bob');
    const ids: string[] = [];
    const say = async () => {
      const id = uuid();
      await stub.send('alice', { id, text: `m${ids.push(id)}` });
      await stub.mark('bob', 'read', Number.MAX_SAFE_INTEGER);
    };
    for (let i = 0; i < n; i++) await say();
    return { stub, ids, say };
  }
  const texts = (ms: { text: string | null }[] | null) => ms!.map((m) => m.text);

  it('from includes the message it names, across cursor gaps', async () => {
    const { stub } = await gapped(8);
    const all = (await stub.history('bob', {}))!;
    expect(all[4]!.seq - all[3]!.seq).toBeGreaterThan(1);
    expect(texts(await stub.history('bob', { from: all[4]!.seq, limit: 3 }))).toEqual(['m5', 'm6', 'm7']);
    expect(texts(await stub.history('bob', { from: all[7]!.seq }))).toEqual(['m8']);
    expect(await stub.history('bob', { from: all[7]!.seq + 1 })).toEqual([]);
  });

  it('aroundId centres on the message; unknown is null, unsent is there without words', async () => {
    const { stub, ids } = await gapped(8);
    expect(texts(await stub.history('bob', { aroundId: ids[4]!, limit: 4 }))).toEqual(['m3', 'm4', 'm5', 'm6']);
    expect(await stub.history('bob', { aroundId: 'nope' })).toBeNull();
    await stub.unsend('alice', ids[4]!);
    const page = (await stub.history('bob', { aroundId: ids[4]!, limit: 4 }))!;
    expect(page.find((m) => m.id === ids[4])).toMatchObject({ text: null, deletedAt: expect.any(Number) });
  });

  it('a forwarded pair is never cut at either end', async () => {
    const { stub, ids, say } = await gapped(2);
    const [first, note] = [uuid(), uuid()];
    expect(await stub.forward('alice', first, note, { text: 'forwarded', attachments: [], linkPreview: null, note: 'note' })).toBe(true);
    await say();
    await say();
    const all = (await stub.history('bob', {}))!;
    const idsOf = (ms: { id: string }[] | null) => ms!.map((m) => m.id);
    const [m1, m2, m3, m4] = ids as [string, string, string, string];
    const seqOf = (id: string) => all.find((m) => m.id === id)!.seq;

    expect(idsOf(await stub.history('bob', { from: seqOf(note), limit: 2 }))).toEqual([first, note, m3]);
    expect(idsOf(await stub.history('bob', { from: seqOf(m2), limit: 2 }))).toEqual([m2, first, note]);
    expect(idsOf(await stub.history('bob', { aroundId: m3, limit: 2 }))).toEqual([first, note, m3]);
    expect(idsOf(await stub.history('bob', { aroundId: m2, limit: 3 }))).toEqual([m1, m2, first, note]);
    expect(idsOf(await stub.history('bob', { aroundId: note, limit: 1 }))).toEqual([first, note]);
    expect(idsOf(await stub.history('bob', { aroundId: m4, limit: 1 }))).toEqual([m4]);
  });

  it('lookup returns what the room has, tombstones without words', async () => {
    const { stub, ids } = await gapped(4);
    await stub.unsend('alice', ids[2]!);
    const found = await stub.lookup('bob', [ids[2]!, 'nope', ids[1]!]);
    expect(found.map((m) => [m.id, m.text])).toEqual([[ids[1], 'm2'], [ids[2], null]]);
    expect(await rejection(stub, (i) => i.lookup('mallory', [ids[1]!]))).toBe(true);
  });
});

describe('ChatRoom.mark / summary', () => {
  it('read cursor only moves forward, is clamped, and fans out member.read', async () => {
    const stub = await newRoom('alice', 'bob');
    for (let i = 0; i < 3; i++) await stub.send('alice', { id: uuid(), text: `m${i}` });
    const before = await eventCount(stub);
    await stub.mark('bob', 'read', 2);
    expect(await eventCount(stub)).toBe(before + 2); // member.read + member.delivered (raised to read)
    await stub.mark('bob', 'read', 2); // same value
    await stub.mark('bob', 'read', 1); // lower
    expect(await eventCount(stub)).toBe(before + 2);

    await stub.mark('bob', 'read', 999); // clamped to the highest seq (3)
    const s = (await stub.summary('alice'))!;
    const bob = s.members.find((m) => m.userId === 'bob')!;
    expect(bob.lastReadSeq).toBe(3);
    expect(bob.lastDeliveredSeq).toBe(3);
    const r = await stub.eventsSince('alice', before);
    if (r.reset) throw new Error('reset');
    expect(r.events.filter((e) => e.kind === 'member.read')).toMatchObject([
      { userId: 'bob', seq: 2 },
      { userId: 'bob', seq: 3 },
    ]);
    expect(await rejection(stub, (i) => i.mark('mallory', 'read', 1))).toBe(true);
  });

  it('delivered moves forward only and emits member.delivered', async () => {
    const stub = await newRoom('alice', 'bob');
    await stub.send('alice', { id: uuid(), text: 'a' });
    await stub.send('alice', { id: uuid(), text: 'b' });
    await stub.mark('bob', 'delivered', 1);
    await stub.mark('bob', 'delivered', 1);
    const r = await stub.eventsSince('alice', 2);
    if (r.reset) throw new Error('reset');
    expect(r.events).toMatchObject([{ kind: 'member.delivered', userId: 'bob', seq: 1 }]);
  });

  it("unread counts only others' live messages after my read cursor", async () => {
    const stub = await newRoom('alice', 'bob');
    const ids = [uuid(), uuid(), uuid()];
    await stub.send('alice', { id: ids[0]!, text: '1' });
    await stub.send('alice', { id: ids[1]!, text: '2' });
    await stub.send('bob', { id: uuid(), text: 'mine' });
    await stub.send('alice', { id: ids[2]!, text: '3' });
    expect((await stub.summary('bob'))?.unread).toBe(3);
    expect((await stub.summary('alice'))?.unread).toBe(1); // bob's message
    await stub.unsend('alice', ids[1]!);
    expect((await stub.summary('bob'))?.unread).toBe(2);
    await stub.mark('bob', 'read', 1);
    expect((await stub.summary('bob'))?.unread).toBe(1);
    const sum = (await stub.summary('bob'))!;
    expect(sum.lastMessage).toMatchObject({ seq: 4 });
    expect(sum.lastCursor).toBe(7); // 4 messages, 1 unsend, read + delivered
    expect(await stub.summary('mallory')).toBeNull();
  });
});

describe('typing', () => {
  it('reaches the other member only and is not stored', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await post('/api/friends/requests', { username: b.user.username }, a.cookie);
    await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
    const { results } = await env.DB.prepare('SELECT id FROM rooms').all<{ id: string }>();
    const roomId = results[results.length - 1]!.id;
    const stub = room(roomId);
    const sa = await openSocket(a.cookie);
    const sb = await openSocket(b.cookie);
    await sa.next().catch(() => undefined);
    const before = await eventCount(stub);

    sa.ws.send(JSON.stringify({ t: 'typing', roomId }));
    expect(await nextOfType(sb, 'typing')).toEqual({ t: 'typing', roomId, userId: a.user.id });
    await expect(sa.next()).rejects.toThrow(); // not echoed to the typist
    expect(await eventCount(stub)).toBe(before);
    sa.ws.close();
    sb.ws.close();
  });

  it('is ignored for a non-member or a member who cannot send', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await post('/api/friends/requests', { username: b.user.username }, a.cookie);
    await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
    const { results } = await env.DB.prepare('SELECT id FROM rooms').all<{ id: string }>();
    const roomId = results[results.length - 1]!.id;
    const stub = room(roomId);
    const sb = await openSocket(b.cookie);
    await stub.setCanSend(a.user.id, false);
    await stub.typing(a.user.id);
    await stub.typing('mallory');
    await expect(sb.next()).rejects.toThrow();
    sb.ws.close();
  });
});

describe('UserHub sync frames', () => {
  it('hello returns events for a room and nothing for a non-member room; reset when too far behind', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const c = await signup('Carol');
    await post('/api/friends/requests', { username: b.user.username }, a.cookie);
    await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
    const { results } = await env.DB.prepare('SELECT id FROM rooms').all<{ id: string }>();
    const roomId = results[results.length - 1]!.id;
    const stub = room(roomId);
    await stub.send(a.user.id, { id: uuid(), text: 'hello bob' });

    const sb = await openSocket(b.cookie);
    sb.ws.send(JSON.stringify({ t: 'hello', cursors: { [roomId]: 0, [uuid()]: 0 } }));
    const m = await nextOfType(sb, 'events');
    expect(m).toMatchObject({ t: 'events', roomId, events: [{ kind: 'message.created', message: { text: 'hello bob' } }] });

    // Up to date: an explicit empty reply, not silence.
    sb.ws.send(JSON.stringify({ t: 'hello', cursors: { [roomId]: 1 } }));
    expect(await nextOfType(sb, 'events')).toEqual({ t: 'events', roomId, events: [] });

    // Carol is not a member: she gets nothing.
    const sc = await openSocket(c.cookie);
    sc.ws.send(JSON.stringify({ t: 'hello', cursors: { [roomId]: 0 } }));
    await expect(sc.next()).rejects.toThrow();

    // Too far behind: reset.
    await runInDurableObject(stub, (_i, s) => {
      for (let i = 100; i < 601; i++) {
        s.storage.sql.exec("INSERT INTO events (cursor, kind, payload) VALUES (?, 'member.read', '{}')", i);
      }
    });
    sb.ws.send(JSON.stringify({ t: 'hello', cursors: { [roomId]: 0 } }));
    expect(await nextOfType(sb, 'reset')).toEqual({ t: 'reset', roomId });
    sb.ws.close();
    sc.ws.close();
  });

  it('hello answers every member room once, per room; a failing room gets reset; non-member nothing', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const d = await signup('Dave');
    await post('/api/friends/requests', { username: b.user.username }, a.cookie);
    await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
    await post('/api/friends/requests', { username: d.user.username }, a.cookie);
    await post(`/api/friends/${a.user.id}/accept`, {}, d.cookie);
    const rows = await env.DB.prepare('SELECT room_id FROM room_members WHERE user_id = ?')
      .bind(a.user.id)
      .all<{ room_id: string }>();
    const [r1, r2] = rows.results.map((r) => r.room_id) as [string, string];
    await room(r1).send(a.user.id, { id: uuid(), text: 'x' });
    // D1 lists a room the room object does not know: eventsSince throws there.
    const broken = uuid();
    await env.DB.prepare("INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'member', 1)")
      .bind(broken, a.user.id)
      .run();

    const sa = await openSocket(a.cookie);
    const notMine = uuid();
    sa.ws.send(JSON.stringify({ t: 'hello', cursors: { [r1]: 0, [r2]: 0, [broken]: 0, [notMine]: 0 } }));
    const got = new Map<string, ServerMsg>();
    for (let i = 0; i < 3; i++) {
      const m = await sa.next();
      if (m.t === 'events' || m.t === 'reset') got.set(m.roomId, m);
    }
    expect(got.size).toBe(3);
    expect(got.get(r1)).toMatchObject({ t: 'events', events: [{ kind: 'message.created' }] });
    expect(got.get(r2)).toEqual({ t: 'events', roomId: r2, events: [] });
    expect(got.get(broken)).toEqual({ t: 'reset', roomId: broken });
    await expect(sa.next()).rejects.toThrow(); // nothing for the room that is not mine
    sa.ws.close();
  });

  it('a hello reply that cannot be sent (e.g. too large) falls back to reset', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await post('/api/friends/requests', { username: b.user.username }, a.cookie);
    await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
    const { results } = await env.DB.prepare('SELECT id FROM rooms').all<{ id: string }>();
    const roomId = results[results.length - 1]!.id;
    await room(roomId).send(a.user.id, { id: uuid(), text: 'x' });
    const sb = await openSocket(b.cookie);
    // Production refuses frames over 1 MiB; locally an events frame is made to throw instead.
    const original = WebSocket.prototype.send;
    WebSocket.prototype.send = function (this: WebSocket, data: Parameters<WebSocket['send']>[0]) {
      if (typeof data === 'string' && data.startsWith('{"t":"events"')) throw new Error('message too large');
      return original.call(this, data);
    };
    try {
      sb.ws.send(JSON.stringify({ t: 'hello', cursors: { [roomId]: 0 } }));
      expect(await sb.next()).toEqual({ t: 'reset', roomId });
    } finally {
      WebSocket.prototype.send = original;
    }
    sb.ws.close();
  });

  it('read over a socket is clamped and fans out member.read; invalid seq closes 1008', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await post('/api/friends/requests', { username: b.user.username }, a.cookie);
    await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
    const { results } = await env.DB.prepare('SELECT id FROM rooms').all<{ id: string }>();
    const roomId = results[results.length - 1]!.id;
    const stub = room(roomId);
    await stub.send(a.user.id, { id: uuid(), text: 'x' });
    const sa = await openSocket(a.cookie);
    const sb = await openSocket(b.cookie);

    sb.ws.send(JSON.stringify({ t: 'read', roomId, seq: 50 }));
    let got: RoomEvent | undefined;
    for (let i = 0; i < 5 && !got; i++) {
      const m = await sa.next();
      if (m.t === 'events') got = m.events.find((e) => e.kind === 'member.read');
    }
    expect(got).toMatchObject({ kind: 'member.read', userId: b.user.id, seq: 1 });

    sb.ws.send(JSON.stringify({ t: 'read', roomId, seq: -1 }));
    expect((await sb.closed).code).toBe(1008);
    sa.ws.close();
  });
});
