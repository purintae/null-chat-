import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { RoomEvent, ServerMsg } from '../../src/shared/protocol';
import { openSocket, post, signup } from './helpers';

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

async function countRows(stub: ReturnType<typeof room>, table: 'events' | 'messages'): Promise<number> {
  return runInDurableObject(stub, (_i, state) => {
    const row = state.storage.sql.exec(`SELECT COUNT(*) AS n FROM ${table}`).one() as { n: number };
    return row.n;
  });
}

describe('ChatRoom.send', () => {
  it('assigns increasing seq and stores the created event', async () => {
    const stub = await newRoom('jean', 'bob');
    const a = await stub.send('jean', { id: uuid(), text: 'one' });
    const b = await stub.send('bob', { id: uuid(), text: 'two' });
    expect(a).toMatchObject({ ok: true, seq: 1 });
    expect(b).toMatchObject({ ok: true, seq: 2 });
    const events = await runInDurableObject(stub, (_i, state) =>
      state.storage.sql.exec('SELECT cursor, kind, payload FROM events ORDER BY cursor').toArray(),
    );
    expect(events.map((e) => [e.cursor, e.kind])).toEqual([
      [1, 'message.created'],
      [2, 'message.created'],
    ]);
    const ev = JSON.parse(events[1]!.payload as string) as RoomEvent;
    expect(ev).toMatchObject({ cursor: 2, kind: 'message.created', message: { seq: 2, senderId: 'bob', text: 'two' } });
  });

  it('resending the same id returns the same seq and creates no second event', async () => {
    const stub = await newRoom('jean', 'bob');
    const id = uuid();
    const a = await stub.send('jean', { id, text: 'hi' });
    const b = await stub.send('jean', { id, text: 'hi' });
    expect(b).toEqual(a);
    expect(await countRows(stub, 'events')).toBe(1);
    expect(await countRows(stub, 'messages')).toBe(1);
  });

  it('same id from a different sender is invalid and overwrites nothing', async () => {
    const stub = await newRoom('jean', 'bob');
    const id = uuid();
    await stub.send('jean', { id, text: 'mine' });
    expect(await stub.send('bob', { id, text: 'steal' })).toEqual({ ok: false, reason: 'invalid' });
    expect(await countRows(stub, 'events')).toBe(1);
    const text = await runInDurableObject(stub, (_i, s) => (s.storage.sql.exec('SELECT text FROM messages').one() as { text: string }).text);
    expect(text).toBe('mine');
  });

  it('retrying a stored id after losing can_send returns the original result', async () => {
    const stub = await newRoom('jean', 'bob');
    const id = uuid();
    const first = await stub.send('jean', { id, text: 'hi' });
    await stub.setCanSend('jean', false);
    expect(await stub.send('jean', { id, text: 'hi' })).toEqual(first);
    expect(await countRows(stub, 'events')).toBe(1);
  });

  it('a non-member resending someone else\'s id gets not_allowed, not invalid', async () => {
    const stub = await newRoom('jean', 'bob');
    const id = uuid();
    await stub.send('jean', { id, text: 'hi' });
    expect(await stub.send('mallory', { id, text: 'hi' })).toEqual({ ok: false, reason: 'not_allowed' });
  });

  it('non-member and can_send=0 get not_allowed and nothing is stored', async () => {
    const stub = await newRoom('jean', 'bob');
    expect(await stub.send('mallory', { id: uuid(), text: 'x' })).toEqual({ ok: false, reason: 'not_allowed' });
    await stub.setCanSend('bob', false);
    expect(await stub.send('bob', { id: uuid(), text: 'x' })).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await countRows(stub, 'events')).toBe(0);
    expect(await countRows(stub, 'messages')).toBe(0);
  });

  it('a never-initialised room is not_allowed', async () => {
    const stub = room(uuid());
    expect(await stub.send('jean', { id: uuid(), text: 'x' })).toEqual({ ok: false, reason: 'not_allowed' });
  });

  it('4001-char text is too_long; whitespace-only and non-UUID id are invalid; 4000 is fine', async () => {
    const stub = await newRoom('jean');
    expect(await stub.send('jean', { id: uuid(), text: 'a'.repeat(4001) })).toEqual({ ok: false, reason: 'too_long' });
    expect(await stub.send('jean', { id: uuid(), text: ' \n\t ' })).toEqual({ ok: false, reason: 'invalid' });
    expect(await stub.send('jean', { id: 'not-a-uuid', text: 'x' })).toEqual({ ok: false, reason: 'invalid' });
    expect(await stub.send('jean', { id: uuid().toUpperCase(), text: 'x' })).toMatchObject({ ok: true });
    expect(await stub.send('jean', { id: uuid(), text: ' padded ' })).toMatchObject({ ok: true });
    const texts = await runInDurableObject(stub, (_i, s) => s.storage.sql.exec('SELECT text FROM messages ORDER BY seq').toArray().map((r) => r.text));
    expect(texts).toEqual(['x', ' padded ']);
    expect(await countRows(stub, 'events')).toBe(2);
  });

  it('reply to a missing message is not_found; to an existing one works', async () => {
    const stub = await newRoom('jean');
    expect(await stub.send('jean', { id: uuid(), text: 'x', replyToId: uuid() })).toEqual({ ok: false, reason: 'not_found' });
    const first = uuid();
    await stub.send('jean', { id: first, text: 'x' });
    expect(await stub.send('jean', { id: uuid(), text: 'y', replyToId: first })).toMatchObject({ ok: true, seq: 2 });
    expect(await countRows(stub, 'events')).toBe(2);
  });

  it('10 concurrent sends get 10 distinct consecutive seqs', async () => {
    const stub = await newRoom('jean', 'bob');
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => stub.send(i % 2 ? 'jean' : 'bob', { id: uuid(), text: `m${i}` })),
    );
    const seqs = results.map((r) => (r.ok ? r.seq : -1)).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('end-to-end over sockets: A sends, A gets ack, B and A get events with the same seq; blocked sender is nacked', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    expect((await post('/api/friends/requests', { username: b.user.username }, a.cookie)).status).toBe(202);
    expect((await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie)).status).toBe(200);
    const { results } = await env.DB.prepare('SELECT id FROM rooms').all<{ id: string }>();
    const roomId = results[results.length - 1]!.id;

    const sa = await openSocket(a.cookie);
    const sb = await openSocket(b.cookie);
    // drain presence notifications
    const id = uuid();
    sa.ws.send(JSON.stringify({ t: 'send', roomId, id, text: 'hello' }));

    const wanted = async (s: typeof sa, t: string) => {
      for (let i = 0; i < 5; i++) {
        const m = await s.next();
        if (m.t === t) return m;
      }
      throw new Error(`no ${t}`);
    };
    // `ack` and `events` may reach the sender in either order: collect until both were seen.
    let ack: ServerMsg | undefined;
    let evA: ServerMsg | undefined;
    for (let i = 0; i < 10 && !(ack && evA); i++) {
      const m = await sa.next();
      if (m.t === 'ack') ack = m;
      else if (m.t === 'events') evA = m;
    }
    expect(ack).toMatchObject({ t: 'ack', id, seq: 1 });
    if (!evA) throw new Error('sender got no events');
    const evB = await wanted(sb, 'events');
    for (const ev of [evA, evB]) {
      expect(ev).toMatchObject({ t: 'events', roomId });
      if (ev.t !== 'events') throw new Error();
      expect(ev.events[0]).toMatchObject({ cursor: 1, kind: 'message.created', message: { id, seq: 1, senderId: a.user.id, text: 'hello' } });
    }

    expect((await post(`/api/friends/${b.user.id}/block`, {}, a.cookie)).status).toBe(200);
    const id2 = uuid();
    sb.ws.send(JSON.stringify({ t: 'send', roomId, id: id2, text: 'nope' }));
    expect(await wanted(sb, 'nack')).toEqual({ t: 'nack', id: id2, reason: 'not_allowed' });
    sa.ws.close(1000);
    sb.ws.close(1000);
  });
});
