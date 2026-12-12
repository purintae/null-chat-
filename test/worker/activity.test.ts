import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { ActivityPage } from '../../src/shared/activity';
import type { ServerMsg } from '../../src/shared/protocol';
import { del, get, openSocket, post, signup, type TestSocket } from './helpers';

type U = Awaited<ReturnType<typeof signup>>;

const activity = async (u: U, query = ''): Promise<ActivityPage> => {
  const res = await get(`/api/activity${query}`, u.cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as ActivityPage;
};
const requestFriend = (from: U, to: U) => post('/api/friends/requests', { username: to.user.username }, from.cookie);
const accept = (me: U, other: U) => post(`/api/friends/${other.user.id}/accept`, {}, me.cookie);

/** Skips unrelated frames until one of type `t` arrives. */
async function nextOf<T extends ServerMsg['t']>(s: TestSocket, t: T): Promise<Extract<ServerMsg, { t: T }>> {
  for (let i = 0; i < 10; i++) {
    const m = await s.next();
    if (m.t === t) return m as Extract<ServerMsg, { t: T }>;
  }
  throw new Error(`no ${t} frame`);
}

const hub = (u: U) => env.USER_HUB.get(env.USER_HUB.idFromName(u.user.id));

describe('activity log', () => {
  it('a new friend request shows up for the receiver and pings their socket', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const sock = await openSocket(b.cookie);
    expect((await requestFriend(a, b)).status).toBe(202);
    await nextOf(sock, 'activity.changed');

    const page = await activity(b);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      kind: 'friend.request',
      resolution: null,
      actor: { userId: a.user.id, username: a.user.username, profileName: 'Alice', isFriend: false },
    });
    expect(page.unseen).toBe(1);
    expect(page.hasMore).toBe(false);
    // The sender gets nothing for their own request.
    expect((await activity(a)).items).toHaveLength(0);
  });

  it('accepting resolves the receiver row and tells the sender', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await requestFriend(a, b);
    expect((await accept(b, a)).status).toBe(200);

    expect((await activity(b)).items[0]).toMatchObject({ kind: 'friend.request', resolution: 'accepted' });
    const mine = await activity(a);
    expect(mine.items).toHaveLength(1);
    expect(mine.items[0]).toMatchObject({
      kind: 'friend.accepted',
      resolution: null,
      actor: { userId: b.user.id, isFriend: true },
    });
  });

  it('declining resolves the receiver row and gives the sender nothing', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await requestFriend(a, b);
    expect((await post(`/api/friends/${a.user.id}/decline`, {}, b.cookie)).status).toBe(200);
    expect((await activity(b)).items[0]).toMatchObject({ kind: 'friend.request', resolution: 'declined' });
    expect((await activity(a)).items).toHaveLength(0);
  });

  it('blocking a pending requester resolves the row as blocked', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await requestFriend(a, b);
    expect((await post(`/api/friends/${a.user.id}/block`, {}, b.cookie)).status).toBe(200);
    expect((await activity(b)).items[0]).toMatchObject({ kind: 'friend.request', resolution: 'blocked' });
    expect((await activity(a)).items).toHaveLength(0);
  });

  it('blocking a requester who had already blocked me reads as blocked too (no tell)', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await requestFriend(a, b);
    // Alice blocks Bob after asking: her open request leaves Bob's list (it could be anything).
    expect((await post(`/api/friends/${b.user.id}/block`, {}, a.cookie)).status).toBe(200);
    expect((await activity(b)).items).toHaveLength(0);
    // Bob blocks Alice (from her page): her block stands, and his row reads exactly as after any block.
    expect((await post(`/api/friends/${a.user.id}/block`, {}, b.cookie)).status).toBe(200);
    expect((await activity(b)).items[0]).toMatchObject({ kind: 'friend.request', resolution: 'blocked' });
    const rel = await env.DB.prepare('SELECT blocked_by FROM relationships WHERE status = ?').bind('blocked').all<{ blocked_by: string }>();
    expect(rel.results.map((r) => r.blocked_by)).toContain(a.user.id);
  });

  it('an open request from someone who then blocked me is gone, and not counted as new', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await requestFriend(b, a);
    expect((await activity(a)).items).toHaveLength(1);
    expect((await post(`/api/friends/${a.user.id}/block`, {}, b.cookie)).status).toBe(200);

    const page = await activity(a);
    expect(page.items.some((i) => i.kind === 'friend.request' && i.actor?.userId === b.user.id)).toBe(false);
    expect(page.unseen).toBe(0);
  });

  it('an open request from a deleted account is dropped', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const admin = await signup('Admin');
    await env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(admin.user.id).run();
    await requestFriend(b, a);
    expect((await del(`/api/admin/users/${b.user.id}`, admin.cookie)).status).toBe(204);

    const page = await activity(a);
    expect(page.items).toHaveLength(0);
    expect(page.unseen).toBe(0);
  });

  it('an answered request stays as history after the requester blocks me', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await requestFriend(b, a);
    expect((await post(`/api/friends/${b.user.id}/decline`, {}, a.cookie)).status).toBe(200);
    expect((await post(`/api/friends/${a.user.id}/block`, {}, b.cookie)).status).toBe(200);

    const items = (await activity(a)).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'friend.request', resolution: 'declined', actor: { userId: b.user.id } });
  });

  it('pruning to 200 rows never drops an unresolved friend.request', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await requestFriend(b, a);
    for (let i = 0; i < 205; i++) {
      await hub(a).activityAdd({ kind: 'login.new', actorUserId: null, refId: `p${i}`, createdAt: Date.now() + 1000 + i });
    }
    const rows = (await hub(a).activityPage(null, 1000)).rows;
    expect(rows.filter((r) => r.kind === 'friend.request' && r.resolution === null)).toHaveLength(1);
    expect(await hub(a).activityResolve('friend.request', b.user.id, 'declined')).toBe(true);
  });

  it('a request sent again after block → unblock is new again: unseen +1 and one activity.changed', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await requestFriend(b, a);
    const first = (await activity(a)).items[0]!;
    await hub(a).activityMarkSeen(Date.now());
    expect((await activity(a)).unseen).toBe(0);

    expect((await post(`/api/friends/${a.user.id}/block`, {}, b.cookie)).status).toBe(200);
    expect((await del(`/api/friends/${a.user.id}/block`, b.cookie)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 5));
    const sock = await openSocket(a.cookie);
    expect((await requestFriend(b, a)).status).toBe(202);
    await nextOf(sock, 'activity.changed');

    const page = await activity(a);
    const reqs = page.items.filter((i) => i.kind === 'friend.request');
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.createdAt).toBeGreaterThan(first.createdAt);
    expect(page.unseen).toBe(1);
    // Exactly one change was broadcast for the re-request.
    await hub(a).activityMarkSeen(1);
    expect((await sock.next()).t).toBe('activity.seen');
  });

  it('an open request from a disabled account is hidden like one from a deleted account', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await requestFriend(b, a);
    expect((await activity(a)).items).toHaveLength(1);
    await env.DB.prepare('UPDATE users SET disabled_at = ? WHERE id = ?').bind(Date.now(), b.user.id).run();
    const page = await activity(a);
    expect(page.items).toHaveLength(0);
    expect(page.unseen).toBe(0);
  });

  it('pages full and exactly once when hidden requests sit between the rows', async () => {
    const a = await signup('Alice');
    // Open requests from nobody who still asks (no pending relationship): never shown.
    for (let i = 0; i < 6; i++) {
      await hub(a).activityAdd({ kind: 'friend.request', actorUserId: `ghost-${i}`, refId: `ghost-${i}`, createdAt: 2000 + i * 2 });
      await hub(a).activityAdd({ kind: 'login.new', actorUserId: null, refId: `s${i}`, createdAt: 2001 + i * 2 });
    }
    const seen: string[] = [];
    let q = '?limit=2';
    for (let guard = 0; guard < 10; guard++) {
      const p = await activity(a, q);
      // Never a short page while more remain, so the client's cursor (its last item) always moves on.
      if (p.hasMore) expect(p.items).toHaveLength(2);
      seen.push(...p.items.map((i) => i.refId!));
      if (!p.hasMore) break;
      const last = p.items[p.items.length - 1]!;
      q = `?limit=2&before=${last.createdAt}&beforeId=${last.id}`;
    }
    expect(seen).toEqual(['s5', 's4', 's3', 's2', 's1', 's0']);
    expect((await activity(a)).unseen).toBe(6);
  });

  it('a login request carries device and expiry, resolves on decision, and reads as expired after its time', async () => {
    const a = await signup('Alice');
    const sock = await openSocket(a.cookie);
    const res = await post('/api/login/request', { username: a.user.username }, undefined, {
      'User-Agent': 'Mozilla/5.0 (iPhone) Safari/605.1',
    });
    const { requestId, expiresAt } = (await res.json()) as { requestId: string; expiresAt: number };
    await nextOf(sock, 'activity.changed');

    let item = (await activity(a)).items[0]!;
    expect(item).toMatchObject({ kind: 'login.request', refId: requestId, resolution: null });
    expect(item.data.deviceLabel).toBe('iPhone · Safari');
    expect(item.data.expiresAt).toBe(expiresAt);

    sock.ws.send(JSON.stringify({ t: 'login.decide', requestId, approve: true }));
    for (let i = 0; i < 40 && item.resolution === null; i++) {
      await new Promise((r) => setTimeout(r, 25));
      item = (await activity(a)).items[0]!;
    }
    expect(item.resolution).toBe('approved');

    // A request nobody answered before its time is reported as expired when read.
    const old = Date.now() - 60_000;
    await hub(a).activityAdd({
      kind: 'login.request',
      actorUserId: null,
      refId: 'old-request',
      data: { deviceLabel: 'Chrome', expiresAt: old },
      createdAt: old - 1000,
    });
    const stale = (await activity(a)).items.find((i) => i.refId === 'old-request')!;
    expect(stale.resolution).toBe('expired');
  });

  it('password and admin-code sign-ins log login.new with the method', async () => {
    const a = await signup('Alice');
    await post('/api/me/password', { password: 'longenough', logoutOthers: false }, a.cookie);
    expect(
      (await post('/api/login/password', { username: a.user.username, password: 'longenough' })).status,
    ).toBe(200);

    const admin = await signup('Admin');
    await env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(admin.user.id).run();
    const created = await post('/api/admin/login-codes', { username: a.user.username }, admin.cookie);
    const { code } = (await created.json()) as { code: string };
    expect((await post('/api/login/code', { username: a.user.username, code })).status).toBe(200);

    const items = (await activity(a)).items.filter((i) => i.kind === 'login.new');
    expect(items.map((i) => i.data.method).sort()).toEqual(['admin_code', 'password']);
    expect(items.every((i) => typeof i.data.deviceLabel === 'string' && i.refId !== null)).toBe(true);
  });

  it('marking seen clears unseen, only moves forward, and pings every socket', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const s1 = await openSocket(b.cookie);
    const s2 = await openSocket(b.cookie);
    await requestFriend(a, b);
    expect((await activity(b)).unseen).toBe(1);

    const at = Date.now();
    expect((await post('/api/activity/seen', { at }, b.cookie)).status).toBe(204);
    expect((await nextOf(s2, 'activity.seen')).seenAt).toBe(at);
    await nextOf(s1, 'activity.seen');
    const page = await activity(b);
    expect(page.unseen).toBe(0);
    expect(page.seenAt).toBe(at);

    await post('/api/activity/seen', { at: at - 5000 }, b.cookie);
    expect((await activity(b)).seenAt).toBe(at);
    expect((await post('/api/activity/seen', { at: 'x' }, b.cookie)).status).toBe(400);
  });

  it('a sender who was unfriended still sees the row, marked not a friend', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await requestFriend(a, b);
    await accept(b, a);
    expect((await activity(a)).items[0]!.actor?.isFriend).toBe(true);
    expect((await del(`/api/friends/${b.user.id}`, a.cookie)).status).toBe(200);

    const item = (await activity(a)).items[0]!;
    expect(item.kind).toBe('friend.accepted');
    expect(item.actor).toMatchObject({ userId: b.user.id, username: b.user.username, isFriend: false });
  });

  it('a deleted account reads as an empty username and never breaks the list', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const admin = await signup('Admin');
    await env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(admin.user.id).run();
    await requestFriend(a, b);
    await accept(b, a);

    // Alice keeps "Bob accepted" (history) after Bob's account is deleted.
    expect((await del(`/api/admin/users/${b.user.id}`, admin.cookie)).status).toBe(204);
    const page = await activity(a);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ kind: 'friend.accepted' });
    expect(page.items[0]!.actor).toEqual({ userId: b.user.id, username: '', profileName: '', avatarId: null, isFriend: false });
  });

  it('a request pending from before the log shows up once, however often it is loaded', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const [x, y] = a.user.id < b.user.id ? [a.user.id, b.user.id] : [b.user.id, a.user.id];
    const created = Date.now() - 86_400_000;
    await env.DB.prepare(
      `INSERT INTO relationships (user_a, user_b, status, requested_by, created_at, updated_at)
       VALUES (?, ?, 'pending', ?, ?, ?)`,
    )
      .bind(x, y, a.user.id, created, created)
      .run();

    const first = await activity(b);
    const second = await activity(b);
    for (const page of [first, second]) {
      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({ kind: 'friend.request', actor: { userId: a.user.id } });
    }
    // The same request arriving live afterwards must not double it either.
    await requestFriend(a, b);
    expect((await activity(b)).items).toHaveLength(1);
  });

  it('pages newest first with an accurate hasMore and clamps limit', async () => {
    const a = await signup('Alice');
    for (let i = 0; i < 5; i++) {
      await hub(a).activityAdd({ kind: 'login.new', actorUserId: null, refId: `s${i}`, createdAt: 1000 + i });
    }
    const p1 = await activity(a, '?limit=2');
    expect(p1.items.map((i) => i.refId)).toEqual(['s4', 's3']);
    expect(p1.hasMore).toBe(true);
    const p2 = await activity(a, `?limit=2&before=${p1.items[1]!.createdAt}`);
    expect(p2.items.map((i) => i.refId)).toEqual(['s2', 's1']);
    const p3 = await activity(a, `?limit=2&before=${p2.items[1]!.createdAt}`);
    expect(p3.items.map((i) => i.refId)).toEqual(['s0']);
    expect(p3.hasMore).toBe(false);
    expect((await activity(a, '?limit=0')).items).toHaveLength(1);
  });

  it('keeps only the newest 200 rows', async () => {
    const a = await signup('Alice');
    for (let i = 0; i < 205; i++) {
      await hub(a).activityAdd({ kind: 'login.new', actorUserId: null, refId: `s${i}`, createdAt: 1000 + i });
    }
    const all = (await hub(a).activityPage(null, 1000)).rows;
    expect(all).toHaveLength(200);
    expect(all[0]!.refId).toBe('s204');
    expect(all[199]!.refId).toBe('s5');
  });

  it('an old pending request is added even when the log is full, once, with one broadcast', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    for (let i = 0; i < 200; i++) {
      await hub(b).activityAdd({ kind: 'login.new', actorUserId: null, refId: `s${i}`, createdAt: Date.now() + i });
    }
    const [x, y] = a.user.id < b.user.id ? [a.user.id, b.user.id] : [b.user.id, a.user.id];
    const old = Date.now() - 86_400_000;
    await env.DB.prepare(
      `INSERT INTO relationships (user_a, user_b, status, requested_by, created_at, updated_at)
       VALUES (?, ?, 'pending', ?, ?, ?)`,
    )
      .bind(x, y, a.user.id, old, old)
      .run();
    const sock = await openSocket(b.cookie);
    await activity(b, '?limit=50');
    await nextOf(sock, 'activity.changed');
    for (let i = 0; i < 3; i++) await activity(b, '?limit=50');
    // Only the first load added it: the next frame is the one this explicit ping produces.
    await hub(b).activityMarkSeen(1);
    expect((await sock.next()).t).toBe('activity.seen');
    const rows = (await hub(b).activityPage(null, 1000)).rows;
    expect(rows).toHaveLength(201);
    expect(rows.filter((r) => r.kind === 'friend.request' && r.actorUserId === a.user.id)).toHaveLength(1);
  });

  it('backfill does not re-add a request that was already resolved', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await requestFriend(a, b);
    await accept(b, a);
    const rel = await env.DB.prepare('SELECT created_at FROM relationships').first<{ created_at: number }>();
    const added = await hub(b).activityBackfill([{ requesterId: a.user.id, createdAt: rel!.created_at }]);
    expect(added).toBe(0);
    const items = (await activity(b)).items.filter((i) => i.kind === 'friend.request');
    expect(items).toHaveLength(1);
    expect(items[0]!.resolution).toBe('accepted');
  });

  it('pages rows that share a created_at exactly once with the compound cursor', async () => {
    const a = await signup('Alice');
    for (let i = 0; i < 5; i++) {
      await hub(a).activityAdd({ kind: 'login.new', actorUserId: null, refId: `t${i}`, createdAt: 5000 });
    }
    const seen: string[] = [];
    let q = '?limit=2';
    for (let guard = 0; guard < 6; guard++) {
      const p = await activity(a, q);
      seen.push(...p.items.map((i) => i.refId!));
      if (!p.hasMore) break;
      const last = p.items[p.items.length - 1]!;
      q = `?limit=2&before=${last.createdAt}&beforeId=${last.id}`;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect((await get('/api/activity?beforeId=x', a.cookie)).status).toBe(400);
  });
});
