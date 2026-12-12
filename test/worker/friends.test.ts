import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { RoomSummary } from '../../src/shared/protocol';
import { FRIEND_REQUEST_PER_USER } from '../../src/shared/limits';
import { makeFriends } from '../../src/worker/friends/service';
import { del, get, nextNoActivity, openSocket, post, signup } from './helpers';

interface Peer {
  userId: string;
  username: string;
  profileName: string;
  online: boolean;
  roomId: string | null;
}
interface FriendLists {
  friends: Peer[];
  incoming: Peer[];
  outgoing: Peer[];
  blocked: Peer[];
}
type U = Awaited<ReturnType<typeof signup>>;

const lists = async (u: U): Promise<FriendLists> => (await get('/api/friends', u.cookie)).json();
const request = (from: U, to: U) => post('/api/friends/requests', { username: to.user.username }, from.cookie);
const accept = (me: U, other: U) => post(`/api/friends/${other.user.id}/accept`, {}, me.cookie);

async function befriend(a: U, b: U): Promise<void> {
  expect((await request(a, b)).status).toBe(202);
  expect((await accept(b, a)).status).toBe(200);
}

async function canSend(roomId: string, userId: string): Promise<number | undefined> {
  const stub = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
  return runInDurableObject(stub, (_i, state) => {
    const row = state.storage.sql
      .exec('SELECT can_send FROM members WHERE user_id = ?', userId)
      .toArray()[0] as { can_send: number } | undefined;
    return row?.can_send;
  });
}

async function roomIds(): Promise<string[]> {
  const { results } = await env.DB.prepare('SELECT id FROM rooms').all<{ id: string }>();
  return results.map((r) => r.id);
}

describe('friends', () => {
  it('request → accept creates exactly one direct room for the pair', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    expect((await request(a, b)).status).toBe(202);
    expect((await lists(b)).incoming.map((p) => p.userId)).toEqual([a.user.id]);
    expect((await lists(a)).outgoing.map((p) => p.userId)).toEqual([b.user.id]);

    expect((await accept(b, a)).status).toBe(200);
    expect((await accept(b, a)).status).toBe(200); // idempotent

    const rooms = await env.DB.prepare('SELECT id, kind, direct_key FROM rooms').all<{
      id: string;
      kind: string;
      direct_key: string;
    }>();
    expect(rooms.results).toHaveLength(1);
    const room = rooms.results[0]!;
    expect(room.kind).toBe('direct');
    expect(room.direct_key).toBe([a.user.id, b.user.id].sort().join(':'));
    const members = await env.DB.prepare('SELECT user_id, role FROM room_members WHERE room_id = ?')
      .bind(room.id)
      .all<{ user_id: string; role: string }>();
    expect(members.results.map((m) => m.user_id).sort()).toEqual([a.user.id, b.user.id].sort());
    expect(members.results.every((m) => m.role === 'member')).toBe(true);
    expect(await canSend(room.id, a.user.id)).toBe(1);
    expect(await canSend(room.id, b.user.id)).toBe(1);

    const la = await lists(a);
    expect(la.friends).toEqual([
      { userId: b.user.id, username: b.user.username, profileName: 'Bob', avatarId: null, online: false, roomId: room.id },
    ]);
    expect(la.outgoing).toEqual([]);
    expect((await lists(b)).incoming).toEqual([]);
  });

  it('mutual requests auto-accept', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await request(a, b);
    expect((await request(b, a)).status).toBe(202);
    const la = await lists(a);
    expect(la.friends.map((p) => p.userId)).toEqual([b.user.id]);
    expect(la.friends[0]?.roomId).not.toBeNull();
    expect(await roomIds()).toHaveLength(1);
  });

  it('unknown username, self, and existing friend all return identical 202 {}', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const before = await env.DB.prepare('SELECT * FROM relationships').all();
    const bodies: unknown[] = [];
    for (const username of ['nobody-23456a', a.user.username, b.user.username]) {
      const res = await post('/api/friends/requests', { username }, a.cookie);
      expect(res.status).toBe(202);
      bodies.push(await res.json());
    }
    expect(bodies).toEqual([{}, {}, {}]);
    expect((await env.DB.prepare('SELECT * FROM relationships').all()).results).toEqual(before.results);
  });

  it('declined request still shows as outgoing for the requester and disappears for the recipient', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await request(a, b);
    expect((await post(`/api/friends/${a.user.id}/decline`, {}, b.cookie)).status).toBe(200);
    expect((await lists(b)).incoming).toEqual([]);
    expect((await lists(a)).outgoing.map((p) => p.userId)).toEqual([b.user.id]);
    const row = await env.DB.prepare('SELECT status, declined_at FROM relationships').first<{
      status: string;
      declined_at: number | null;
    }>();
    expect(row?.status).toBe('pending');
    expect(row?.declined_at).not.toBeNull();
    // Re-requesting does not resurface it for the recipient.
    expect((await request(a, b)).status).toBe(202);
    expect((await lists(b)).incoming).toEqual([]);
    // But if the recipient requests back, it is accepted immediately.
    expect((await request(b, a)).status).toBe(202);
    expect((await lists(a)).friends.map((p) => p.userId)).toEqual([b.user.id]);
  });

  it('blocked user cannot send a new request (still 202, nothing stored)', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    expect((await post(`/api/friends/${b.user.id}/block`, {}, a.cookie)).status).toBe(200);
    const before = await env.DB.prepare('SELECT * FROM relationships').all();
    const res = await request(b, a);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({});
    expect((await env.DB.prepare('SELECT * FROM relationships').all()).results).toEqual(before.results);
    expect((await lists(a)).blocked.map((p) => p.userId)).toEqual([b.user.id]);
    const lb = await lists(b);
    expect(lb).toEqual({ friends: [], incoming: [], outgoing: [], blocked: [] });
    // Blocker cannot request the blocked person either; only the blocker can unblock.
    expect((await request(a, b)).status).toBe(202);
    expect((await del(`/api/friends/${a.user.id}/block`, b.cookie)).status).toBe(404);
    expect((await del(`/api/friends/${b.user.id}/block`, a.cookie)).status).toBe(200);
    expect((await env.DB.prepare('SELECT * FROM relationships').all()).results).toEqual([]);
  });

  it('blocking a friend turns off sending in their existing room', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const [roomId] = await roomIds();
    await post(`/api/friends/${b.user.id}/block`, {}, a.cookie);
    expect(await canSend(roomId!, a.user.id)).toBe(0);
    expect(await canSend(roomId!, b.user.id)).toBe(0);
    expect((await lists(a)).friends).toEqual([]);
  });

  it('unfriend keeps the room but sets canSend false for both', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const [roomId] = await roomIds();
    expect((await del(`/api/friends/${b.user.id}`, a.cookie)).status).toBe(200);
    expect(await roomIds()).toEqual([roomId]);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM room_members').first<{ n: number }>())?.n).toBe(2);
    expect(await canSend(roomId!, a.user.id)).toBe(0);
    expect(await canSend(roomId!, b.user.id)).toBe(0);
    expect((await lists(b)).friends).toEqual([]);
  });

  it('re-friending reuses the same room', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const [roomId] = await roomIds();
    await del(`/api/friends/${b.user.id}`, a.cookie);
    await befriend(b, a);
    expect(await roomIds()).toEqual([roomId]);
    expect(await canSend(roomId!, a.user.id)).toBe(1);
    expect(await canSend(roomId!, b.user.id)).toBe(1);
    expect((await lists(a)).friends[0]?.roomId).toBe(roomId);
  });

  it('21st request in an hour is 429', async () => {
    const a = await signup('Alice');
    for (let i = 0; i < FRIEND_REQUEST_PER_USER.limit; i++) {
      expect((await post('/api/friends/requests', { username: `nobody-2345${'abcdefghjkmnpqrstuvwxyz'[i]}a` }, a.cookie)).status).toBe(202);
    }
    const res = await post('/api/friends/requests', { username: 'nobody-zzzzzz' }, a.cookie);
    expect(res.status).toBe(429);
  });

  it('notifies both users and reports online peers', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const sa = await openSocket(a.cookie);
    const sb = await openSocket(b.cookie);
    await request(a, b);
    expect(await nextNoActivity(sa)).toEqual({ t: 'friends.changed' });
    expect(await nextNoActivity(sb)).toEqual({ t: 'friends.changed' });
    await accept(b, a);
    const seen = new Set<string>();
    for (const s of [sa, sb]) {
      seen.add((await nextNoActivity(s)).t);
      seen.add((await nextNoActivity(s)).t);
    }
    expect(seen).toEqual(new Set(['friends.changed', 'rooms.changed']));
    expect((await lists(a)).friends[0]?.online).toBe(true);
  });

  it('requires a session', async () => {
    expect((await get('/api/friends')).status).toBe(401);
    expect((await post('/api/friends/requests', { username: 'x' })).status).toBe(401);
  });
});

describe('presence is for friends only', () => {
  it('incoming, outgoing and blocked peers are offline even while online', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const c = await signup('Carol');
    const sockets = [await openSocket(a.cookie), await openSocket(b.cookie), await openSocket(c.cookie)];
    await request(a, b);
    await post(`/api/friends/${c.user.id}/block`, {}, a.cookie);
    const la = await lists(a);
    expect(la.outgoing.map((p) => [p.userId, p.online])).toEqual([[b.user.id, false]]);
    expect(la.blocked.map((p) => [p.userId, p.online])).toEqual([[c.user.id, false]]);
    expect((await lists(b)).incoming.map((p) => [p.userId, p.online])).toEqual([[a.user.id, false]]);
    await accept(b, a);
    expect((await lists(a)).friends.map((p) => [p.userId, p.online])).toEqual([[b.user.id, true]]);
    for (const s of sockets) s.ws.close();
  });
});

describe('who is told', () => {
  const hub = (u: U) => env.USER_HUB.get(env.USER_HUB.idFromName(u.user.id));

  it('a decline tells only the decliner, and a block does not tell the blocked user', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const c = await signup('Carol');
    await request(a, b);
    const sa = await openSocket(a.cookie);
    const sb = await openSocket(b.cookie);
    const sc = await openSocket(c.cookie);

    expect((await post(`/api/friends/${a.user.id}/decline`, {}, b.cookie)).status).toBe(200);
    expect(await sb.next()).toEqual({ t: 'friends.changed' });
    await hub(a).deliver({ t: 'rooms.changed' }); // a marker: nothing may arrive before it
    expect(await sa.next()).toEqual({ t: 'rooms.changed' });

    expect((await post(`/api/friends/${c.user.id}/block`, {}, a.cookie)).status).toBe(200);
    expect(await sa.next()).toEqual({ t: 'friends.changed' });
    await hub(c).deliver({ t: 'rooms.changed' });
    expect(await sc.next()).toEqual({ t: 'rooms.changed' });
    for (const s of [sa, sb, sc]) s.ws.close();
  });
});

describe('direct room repair', () => {
  async function wipeRoomObject(roomId: string): Promise<void> {
    await runInDurableObject(env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId)), (_i, state) => {
      state.storage.sql.exec('DELETE FROM members');
      state.storage.sql.exec('DELETE FROM meta');
    });
  }
  const myRooms = async (u: U) => (await (await get('/api/rooms', u.cookie)).json()) as RoomSummary[];

  it('makeFriends never turns a blocked pair into friends (a block that raced an accept)', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const [roomId] = await roomIds();
    await post(`/api/friends/${b.user.id}/block`, {}, a.cookie);
    expect(await makeFriends(env, a.user.id, b.user.id)).toBe(false);
    const rel = await env.DB.prepare('SELECT status FROM relationships').first<{ status: string }>();
    expect(rel?.status).toBe('blocked');
    expect(await canSend(roomId!, a.user.id)).toBe(0);
    expect(await canSend(roomId!, b.user.id)).toBe(0);

    const c = await signup('Carol');
    await post(`/api/friends/${c.user.id}/block`, {}, a.cookie);
    expect(await makeFriends(env, a.user.id, c.user.id)).toBe(false);
    expect(await roomIds()).toEqual([roomId]); // no room opened for the blocked pair
  });

  it('a room object that lost its members is re-initialised from D1 when listed', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const [roomId] = await roomIds();
    await wipeRoomObject(roomId!);
    const rooms = await myRooms(a);
    expect(rooms.map((r) => [r.id, r.canSend, r.peer?.userId])).toEqual([[roomId, true, b.user.id]]);
    expect(await canSend(roomId!, a.user.id)).toBe(1);
    expect(await canSend(roomId!, b.user.id)).toBe(1);
  });

  it('a repaired room between people who are no longer friends stays closed', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const [roomId] = await roomIds();
    await del(`/api/friends/${b.user.id}`, a.cookie);
    await wipeRoomObject(roomId!);
    const rooms = await myRooms(a);
    expect(rooms.map((r) => [r.id, r.canSend])).toEqual([[roomId, false]]);
    expect(await canSend(roomId!, b.user.id)).toBe(0);
  });
});

describe('friends hardening', () => {
  it('a blocked user cannot take over or erase the blocker\'s block', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await post(`/api/friends/${b.user.id}/block`, {}, a.cookie);
    const before = await env.DB.prepare('SELECT * FROM relationships').all();
    const res = await post(`/api/friends/${a.user.id}/block`, {}, b.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
    expect((await lists(a)).blocked.map((p) => p.userId)).toEqual([b.user.id]);
    // Bob's own block is stored (so it survives Alice lifting hers) but the relationship is Alice's.
    expect((await lists(b)).blocked.map((p) => p.userId)).toEqual([a.user.id]);
    expect((await request(b, a)).status).toBe(202);
    expect((await env.DB.prepare('SELECT * FROM relationships').all()).results).toEqual(before.results);
    // Bob lifts his own block: Alice's still stands, untouched.
    expect((await del(`/api/friends/${a.user.id}/block`, b.cookie)).status).toBe(200);
    expect((await env.DB.prepare('SELECT * FROM relationships').all()).results).toEqual(before.results);
    expect((await lists(a)).blocked.map((p) => p.userId)).toEqual([b.user.id]);
    expect((await lists(b)).blocked).toEqual([]);
  });

  it('a failing ChatRoom call during unfriend leaves the friendship intact; retry succeeds', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const [roomId] = await roomIds();
    const stub = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId!));
    await runInDurableObject(stub, (_i, state) => {
      state.storage.sql.exec('DROP TABLE members');
    });
    await expect(del(`/api/friends/${b.user.id}`, a.cookie)).resolves.toMatchObject({ status: 500 });
    expect((await lists(a)).friends.map((p) => p.userId)).toEqual([b.user.id]);
    await runInDurableObject(stub, (_i, state) => {
      state.storage.sql.exec(
        'CREATE TABLE members (user_id TEXT PRIMARY KEY, role TEXT, can_send INTEGER, last_read_seq INTEGER DEFAULT 0, last_delivered_seq INTEGER DEFAULT 0)',
      );
      state.storage.sql.exec("INSERT INTO members (user_id, role, can_send) VALUES (?, 'member', 1), (?, 'member', 1)", a.user.id, b.user.id);
    });
    expect((await del(`/api/friends/${b.user.id}`, a.cookie)).status).toBe(200);
    expect(await canSend(roomId!, a.user.id)).toBe(0);
    expect((await lists(a)).friends).toEqual([]);
  });
});

describe('admin delete account', () => {
  it('admin delete: user gone, sessions closed, rooms stay readable, canSend false', async () => {
    const admin = await signup('Admin');
    await env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(admin.user.id).run();
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const [roomId] = await roomIds();
    const sock = await openSocket(a.cookie);

    expect((await del(`/api/admin/users/${a.user.id}`, admin.cookie)).status).toBe(204);

    expect((await sock.closed).code).toBe(4001);
    expect((await get('/api/me', a.cookie)).status).toBe(401);
    const count = (sql: string, id: string) =>
      env.DB.prepare(sql).bind(id).first<{ n: number }>().then((r) => r?.n);
    expect(await count('SELECT COUNT(*) AS n FROM users WHERE id = ?', a.user.id)).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', a.user.id)).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM room_members WHERE user_id = ?', a.user.id)).toBe(0);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM relationships').first<{ n: number }>()).toEqual({ n: 0 });
    expect(await roomIds()).toEqual([roomId]);
    expect(await canSend(roomId!, a.user.id)).toBe(0);
    expect(await canSend(roomId!, b.user.id)).toBe(1); // b's own flag is untouched; a is just gone
    expect((await lists(b)).friends).toEqual([]);
  });

  it('only admins can delete, unknown is 404, self is 400', async () => {
    const admin = await signup('Admin');
    await env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(admin.user.id).run();
    const u = await signup('Plain');
    const other = await signup('Other');
    expect((await del(`/api/admin/users/${other.user.id}`, u.cookie)).status).toBe(403);
    expect((await del('/api/admin/users/nope', admin.cookie)).status).toBe(404);
    expect((await del(`/api/admin/users/${admin.user.id}`, admin.cookie)).status).toBe(400);
  });
});

describe('add-friend input forms', () => {
  it('accepts the pasted "ลิงก์ของฉัน" URL and @username', async () => {
    const a = await signup('Jean Purin');
    const b = await signup('Mary Lee');
    const c = await signup('Somchai Dee');
    const link = `https://null-chat-dev.example.workers.dev/add/${b.user.username}`;
    expect((await post('/api/friends/requests', { username: link }, a.cookie)).status).toBe(202);
    expect((await post('/api/friends/requests', { username: `@${c.user.username}` }, a.cookie)).status).toBe(202);
    const out = (await lists(a)).outgoing.map((p) => p.username).sort();
    expect(out).toEqual([b.user.username, c.user.username].sort());
  });

  it('rejects a malformed username with 400 before counting it against the rate limit', async () => {
    const a = await signup('Jean Purin');
    const res = await post('/api/friends/requests', { username: 'Jean' }, a.cookie);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid' });
    const row = await env.DB.prepare('SELECT count(*) AS n FROM rate_limits WHERE key = ?')
      .bind(`friend_req:${a.user.id}`)
      .first<{ n: number }>();
    expect(row?.n).toBe(0);
  });
});
