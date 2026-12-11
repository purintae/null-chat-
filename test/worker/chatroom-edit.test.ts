import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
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

async function rawEvents(stub: ReturnType<typeof room>): Promise<{ cursor: number; kind: string; payload: string }[]> {
  return runInDurableObject(stub, (_i, state) =>
    state.storage.sql
      .exec('SELECT cursor, kind, payload FROM events ORDER BY cursor')
      .toArray()
      .map((r) => ({ cursor: r.cursor as number, kind: r.kind as string, payload: r.payload as string })),
  );
}

describe('ChatRoom.edit', () => {
  it('edit updates text and emits message.edited', async () => {
    const stub = await newRoom('jean', 'bob');
    const id = uuid();
    await stub.send('jean', { id, text: 'before' });
    expect(await stub.edit('jean', id, 'after')).toEqual({ ok: true });
    const row = await runInDurableObject(stub, (_i, s) =>
      s.storage.sql.exec('SELECT text, edited_at FROM messages WHERE id = ?', id).one(),
    );
    expect(row.text).toBe('after');
    expect(typeof row.edited_at).toBe('number');
    const events = await rawEvents(stub);
    expect(events.map((e) => [e.cursor, e.kind])).toEqual([
      [1, 'message.created'],
      [2, 'message.edited'],
    ]);
    const ev = JSON.parse(events[1]!.payload) as RoomEvent;
    expect(ev).toMatchObject({ cursor: 2, kind: 'message.edited', id, text: 'after', entities: [] });
  });

  it('validates edit text like send, and unknown ids are not_found', async () => {
    const stub = await newRoom('jean');
    const id = uuid();
    await stub.send('jean', { id, text: 'x' });
    expect(await stub.edit('jean', id, '  \n ')).toEqual({ ok: false, reason: 'invalid' });
    expect(await stub.edit('jean', id, 'a'.repeat(4001))).toEqual({ ok: false, reason: 'too_long' });
    expect(await stub.edit('jean', id, 'a'.repeat(4000))).toEqual({ ok: true });
    expect(await stub.edit('jean', uuid(), 'x')).toEqual({ ok: false, reason: 'not_found' });
    expect(await rawEvents(stub)).toHaveLength(2);
  });

  it('cannot edit or unsend someone else\'s message', async () => {
    const stub = await newRoom('jean', 'bob');
    const id = uuid();
    await stub.send('jean', { id, text: 'mine' });
    expect(await stub.edit('bob', id, 'hacked')).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await stub.unsend('bob', id)).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await stub.edit('mallory', id, 'x')).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await stub.unsend('mallory', id)).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await rawEvents(stub)).toHaveLength(1);
    const text = await runInDurableObject(stub, (_i, s) => s.storage.sql.exec('SELECT text FROM messages').one().text);
    expect(text).toBe('mine');
  });

  it('a member whose can_send is 0 can no longer edit or unsend', async () => {
    const stub = await newRoom('jean', 'bob');
    const id = uuid();
    await stub.send('jean', { id, text: 'mine' });
    await stub.setCanSend('jean', false);
    expect(await stub.edit('jean', id, 'x')).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await stub.unsend('jean', id)).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await rawEvents(stub)).toHaveLength(1);
  });

  it('cannot edit an unsent message (not_found)', async () => {
    const stub = await newRoom('jean');
    const id = uuid();
    await stub.send('jean', { id, text: 'gone' });
    await stub.unsend('jean', id);
    expect(await stub.edit('jean', id, 'back')).toEqual({ ok: false, reason: 'not_found' });
    expect(await rawEvents(stub)).toHaveLength(2);
  });
});

describe('ChatRoom.unsend', () => {
  it('unsend scrubs content from messages AND from the stored created and edited events', async () => {
    const stub = await newRoom('jean', 'bob');
    const id = uuid();
    const other = uuid();
    await stub.send('jean', { id, text: 'SECRET-ORIGINAL' });
    await stub.send('bob', { id: other, text: 'unrelated' });
    await stub.edit('jean', id, 'SECRET-EDITED');
    expect(await stub.unsend('jean', id)).toEqual({ ok: true });

    const row = await runInDurableObject(stub, (_i, s) =>
      s.storage.sql.exec('SELECT text, entities, attachment_ids, deleted_at FROM messages WHERE id = ?', id).one(),
    );
    expect(row.text).toBeNull();
    expect(row.entities).toBe('[]');
    expect(row.attachment_ids).toBe('[]');
    expect(typeof row.deleted_at).toBe('number');

    const events = await rawEvents(stub);
    expect(events.map((e) => [e.cursor, e.kind])).toEqual([
      [1, 'message.created'],
      [2, 'message.created'],
      [3, 'message.edited'],
      [4, 'message.deleted'],
    ]);
    for (const e of events) expect(e.payload).not.toMatch(/SECRET/);
    const created = JSON.parse(events[0]!.payload) as RoomEvent;
    expect(created).toMatchObject({
      kind: 'message.created',
      message: { id, text: null, entities: [], attachmentIds: [] },
    });
    if (created.kind !== 'message.created') throw new Error();
    expect(typeof created.message.deletedAt).toBe('number');
    // an unrelated message is untouched
    expect(events[1]!.payload).toContain('unrelated');
    expect(JSON.parse(events[3]!.payload)).toMatchObject({ cursor: 4, kind: 'message.deleted', id });
  });

  it('unsend twice is ok and emits one deleted event', async () => {
    const stub = await newRoom('jean');
    const id = uuid();
    await stub.send('jean', { id, text: 'x' });
    expect(await stub.unsend('jean', id)).toEqual({ ok: true });
    expect(await stub.unsend('jean', id)).toEqual({ ok: true });
    const kinds = (await rawEvents(stub)).map((e) => e.kind);
    expect(kinds).toEqual(['message.created', 'message.deleted']);
    expect(await stub.unsend('jean', uuid())).toEqual({ ok: false, reason: 'not_found' });
  });
});

/** Collects frames until both an ack/nack and an events frame were seen, in either order. */
async function collect(s: TestSocket): Promise<{ reply: ServerMsg; events: ServerMsg }> {
  let reply: ServerMsg | undefined;
  let events: ServerMsg | undefined;
  for (let i = 0; i < 10 && !(reply && events); i++) {
    const m = await s.next();
    if (m.t === 'ack' || m.t === 'nack') reply = m;
    else if (m.t === 'events') events = m;
  }
  if (!reply || !events) throw new Error('missing reply or events');
  return { reply, events };
}

async function nextOfType(s: TestSocket, t: ServerMsg['t']): Promise<ServerMsg> {
  for (let i = 0; i < 10; i++) {
    const m = await s.next();
    if (m.t === t) return m;
  }
  throw new Error(`no ${t}`);
}

describe('UserHub edit/unsend routing', () => {
  it('edit and unsend over sockets ack with the original seq/createdAt, nack failures, and fan out', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    expect((await post('/api/friends/requests', { username: b.user.username }, a.cookie)).status).toBe(202);
    expect((await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie)).status).toBe(200);
    const { results } = await env.DB.prepare('SELECT id FROM rooms').all<{ id: string }>();
    const roomId = results[results.length - 1]!.id;

    const sa = await openSocket(a.cookie);
    const sb = await openSocket(b.cookie);
    const id = uuid();
    sa.ws.send(JSON.stringify({ t: 'send', roomId, id, text: 'first' }));
    const sent = await collect(sa);
    if (sent.reply.t !== 'ack') throw new Error('send not acked');
    const { seq, createdAt } = sent.reply;
    await nextOfType(sb, 'events');

    sa.ws.send(JSON.stringify({ t: 'edit', roomId, id, text: 'second' }));
    const edited = await collect(sa);
    expect(edited.reply).toEqual({ t: 'ack', id, seq, createdAt });
    expect(edited.events).toMatchObject({ t: 'events', roomId, events: [{ cursor: 2, kind: 'message.edited', id, text: 'second' }] });
    expect(await nextOfType(sb, 'events')).toMatchObject({ events: [{ kind: 'message.edited', text: 'second' }] });

    sb.ws.send(JSON.stringify({ t: 'edit', roomId, id, text: 'hijack' }));
    expect(await nextOfType(sb, 'nack')).toEqual({ t: 'nack', id, reason: 'not_allowed' });
    sa.ws.send(JSON.stringify({ t: 'edit', roomId, id: uuid(), text: 'x' }));
    expect(await nextOfType(sa, 'nack')).toMatchObject({ t: 'nack', reason: 'not_found' });

    sa.ws.send(JSON.stringify({ t: 'unsend', roomId, id }));
    const gone = await collect(sa);
    expect(gone.reply).toEqual({ t: 'ack', id, seq, createdAt });
    expect(gone.events).toMatchObject({ events: [{ cursor: 3, kind: 'message.deleted', id }] });

    sa.ws.send(JSON.stringify({ t: 'unsend', roomId: uuid(), id }));
    expect(await nextOfType(sa, 'nack')).toEqual({ t: 'nack', id, reason: 'not_allowed' });
    sa.ws.close(1000);
    sb.ws.close(1000);
  });
});
