import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { RoomSummary } from '../../src/shared/protocol';
import { ORIGIN, del, get, openSocket, post, signup } from './helpers';
import { SELF } from 'cloudflare:test';

type U = Awaited<ReturnType<typeof signup>>;

async function befriend(a: U, b: U): Promise<string> {
  await post('/api/friends/requests', { username: b.user.username }, a.cookie);
  await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
  const row = await env.DB.prepare(
    'SELECT room_id FROM room_members WHERE user_id = ? AND room_id IN (SELECT room_id FROM room_members WHERE user_id = ?)',
  )
    .bind(a.user.id, b.user.id)
    .first<{ room_id: string }>();
  return row!.room_id;
}

const patchNotify = (roomId: string, body: unknown, cookie?: string): Promise<Response> =>
  SELF.fetch(`${ORIGIN}/api/rooms/${roomId}/notify`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const rooms = async (u: U): Promise<RoomSummary[]> => (await (await get('/api/rooms', u.cookie)).json()) as RoomSummary[];

describe('room notify setting', () => {
  it('defaults to all, PATCH none is reflected and rooms.changed is delivered to me', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const roomId = await befriend(a, b);
    expect((await rooms(a))[0]).toMatchObject({ notify: 'all', blockedByMe: false });

    const sock = await openSocket(a.cookie);
    expect((await patchNotify(roomId, { notify: 'none' }, a.cookie)).status).toBe(204);
    const seen: string[] = [];
    for (let i = 0; i < 5 && !seen.includes('rooms.changed'); i++) seen.push((await sock.next()).t);
    expect(seen).toContain('rooms.changed');
    expect((await rooms(a))[0]!.notify).toBe('none');
    expect((await rooms(b))[0]!.notify).toBe('all'); // per member
    expect((await patchNotify(roomId, { notify: 'all' }, a.cookie)).status).toBe(204);
    expect((await rooms(a))[0]!.notify).toBe('all');
  });

  it('404 for a non-member, 400 for bad values, 401 without a session', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const x = await signup('Xena');
    const roomId = await befriend(a, b);
    expect((await patchNotify(roomId, { notify: 'none' }, x.cookie)).status).toBe(404);
    expect((await patchNotify(roomId, { notify: 'mentions' }, a.cookie)).status).toBe(400);
    expect((await patchNotify(roomId, {}, a.cookie)).status).toBe(400);
    expect((await patchNotify(roomId, 'not json', a.cookie)).status).toBe(400);
    expect((await patchNotify(roomId, { notify: 'none' })).status).toBe(401);
    expect((await rooms(a))[0]!.notify).toBe('all');
  });
});

describe('blockedByMe', () => {
  it('is true only for the blocker, canSend is false for both, and clears after unblock', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    expect((await post(`/api/friends/${b.user.id}/block`, {}, a.cookie)).status).toBe(200);
    const ra = (await rooms(a))[0]!;
    const rb = (await rooms(b))[0]!;
    expect(ra).toMatchObject({ blockedByMe: true, canSend: false });
    expect(rb).toMatchObject({ blockedByMe: false, canSend: false });
    expect((await del(`/api/friends/${b.user.id}/block`, a.cookie)).status).toBe(200);
    expect((await rooms(a))[0]!.blockedByMe).toBe(false);
  });

  it('is false for both sides after unfriending', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    expect((await del(`/api/friends/${b.user.id}`, a.cookie)).status).toBe(200);
    expect((await rooms(a))[0]).toMatchObject({ blockedByMe: false, canSend: false });
    expect((await rooms(b))[0]).toMatchObject({ blockedByMe: false, canSend: false });
  });
});
