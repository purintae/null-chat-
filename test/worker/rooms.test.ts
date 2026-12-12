import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { Message, RoomSummary } from '../../src/shared/protocol';
import { del, get, openSocket, post, signup } from './helpers';

const uuid = (): string => crypto.randomUUID();
const room = (roomId: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));

async function befriend(a: Awaited<ReturnType<typeof signup>>, b: Awaited<ReturnType<typeof signup>>): Promise<string> {
  await post('/api/friends/requests', { username: b.user.username }, a.cookie);
  await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
  const row = await env.DB.prepare(
    'SELECT room_id FROM room_members WHERE user_id = ? AND room_id IN (SELECT room_id FROM room_members WHERE user_id = ?)',
  )
    .bind(a.user.id, b.user.id)
    .first<{ room_id: string }>();
  return row!.room_id;
}

describe('GET /api/rooms', () => {
  it('lists my rooms with peer, unread and last message, newest first; non-member history is 404', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const c = await signup('Carol');
    const empty = await signup('Dave');
    const r1 = await befriend(a, b);
    const r2 = await befriend(a, c);
    await befriend(a, empty);
    await room(r1).send(b.user.id, { id: uuid(), text: 'from bob' });
    await new Promise((r) => setTimeout(r, 5));
    await room(r2).send(c.user.id, { id: uuid(), text: 'from carol 1' });
    await room(r2).send(c.user.id, { id: uuid(), text: 'from carol 2' });

    const res = await get('/api/rooms', a.cookie);
    expect(res.status).toBe(200);
    const rooms = (await res.json()) as RoomSummary[];
    expect(rooms.map((r) => r.id)).toEqual([r2, r1, expect.any(String)]); // empty room last
    expect(rooms[0]).toMatchObject({
      kind: 'direct',
      unread: 2,
      canSend: true,
      peer: { userId: c.user.id, username: c.user.username, profileName: 'Carol', online: false, roomId: r2 },
      lastMessage: { text: 'from carol 2' },
    });
    expect(rooms[1]).toMatchObject({ unread: 1, peer: { userId: b.user.id } });
    expect(rooms[2]).toMatchObject({ unread: 0, lastMessage: null });
    expect(rooms[0]!.members).toHaveLength(2);

    expect((await get('/api/rooms')).status).toBe(401);

    const ok = await get(`/api/rooms/${r1}/messages`, a.cookie);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Message[]).map((m) => m.text)).toEqual(['from bob']);
    expect((await get(`/api/rooms/${r1}/messages`, c.cookie)).status).toBe(404);
    expect((await get(`/api/rooms/${uuid()}/messages`, a.cookie)).status).toBe(404);
  });

  it('history query numbers are validated and honored', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const r = await befriend(a, b);
    for (let i = 1; i <= 6; i++) await room(r).send(a.user.id, { id: uuid(), text: `m${i}` });
    const seqs = async (q: string): Promise<number[]> =>
      ((await (await get(`/api/rooms/${r}/messages${q}`, b.cookie)).json()) as Message[]).map((m) => m.seq);
    expect(await seqs('?limit=2')).toEqual([5, 6]);
    expect(await seqs('?before=5&limit=2')).toEqual([3, 4]);
    expect(await seqs('?around=3&limit=3')).toEqual([2, 3, 4]);
    for (const q of ['?limit=abc', '?before=-1', '?around=1.5', '?limit=0x10', '?before=']) {
      expect((await get(`/api/rooms/${r}/messages${q}`, b.cookie)).status, q).toBe(400);
    }
  });

  it('a peer whose user row is gone shows empty names', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const r = await befriend(a, b);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(b.user.id),
      env.DB.prepare('DELETE FROM relationships WHERE user_a = ?1 OR user_b = ?1').bind(b.user.id),
      env.DB.prepare('DELETE FROM room_members WHERE user_id = ?').bind(b.user.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(b.user.id),
    ]);
    const rooms = (await (await get('/api/rooms', a.cookie)).json()) as RoomSummary[];
    expect(rooms.find((x) => x.id === r)!.peer).toEqual({
      userId: b.user.id,
      username: '',
      profileName: '',
      avatarId: null,
      online: false,
      roomId: r,
    });
  });

  it('shows the peer online only while both may send (friends)', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const r = await befriend(a, b);
    const sock = await openSocket(b.cookie);
    const peerOnline = async () =>
      ((await (await get('/api/rooms', a.cookie)).json()) as RoomSummary[]).find((x) => x.id === r)!.peer!.online;
    expect(await peerOnline()).toBe(true);
    expect((await del(`/api/friends/${b.user.id}`, a.cookie)).status).toBe(200);
    expect(await peerOnline()).toBe(false);
    sock.ws.close();
  });
});
