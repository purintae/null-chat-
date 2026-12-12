import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { PRESENCE_CACHE_TTL_MS } from '../../src/shared/limits';
import type { RoomSummary } from '../../src/shared/protocol';
import type { Env } from '../../src/worker/env';
import { peersById } from '../../src/worker/presence';
import { del, get, openSocket, post, signup } from './helpers';

const hub = (userId: string) => env.USER_HUB.get(env.USER_HUB.idFromName(userId));

async function befriend(a: Awaited<ReturnType<typeof signup>>, b: Awaited<ReturnType<typeof signup>>): Promise<void> {
  await post('/api/friends/requests', { username: b.user.username }, a.cookie);
  await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
}

/** A D1 binding that counts `prepare` calls. */
function countingDb(db: D1Database): D1Database & { prepared: number } {
  const spy = { prepared: 0 } as D1Database & { prepared: number };
  return new Proxy(db, {
    get(target, prop) {
      if (prop === 'prepared') return spy.prepared;
      if (prop === 'prepare') {
        return (sql: string) => {
          spy.prepared++;
          return target.prepare(sql);
        };
      }
      const v = Reflect.get(target, prop) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  }) as D1Database & { prepared: number };
}

describe('peersById', () => {
  it('resolves every id with one prepared statement', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const c = await signup('Carol');
    const spy = countingDb(env.DB);
    const m = await peersById({ ...env, DB: spy } as Env, [a.user.id, b.user.id, c.user.id, 'no-such-user']);
    expect(m.size).toBe(3);
    expect(m.get(b.user.id)).toEqual({ username: b.user.username, profileName: 'Bob', avatarId: null });
    expect(spy.prepared).toBe(1);
  });

  it('does not query D1 for an empty list', async () => {
    const spy = countingDb(env.DB);
    expect((await peersById({ ...env, DB: spy } as Env, [])).size).toBe(0);
    expect(spy.prepared).toBe(0);
  });
});

describe('UserHub.presenceOf', () => {
  it('follows online/offline of a friend without asking their hub again', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);

    expect(await hub(a.user.id).presenceOf([b.user.id])).toEqual({ [b.user.id]: false }); // miss: asked once

    // The cache answers from now on: an announcement flips it even though Bob's hub says offline.
    await hub(a.user.id).deliver({ t: 'online', userId: b.user.id, online: true });
    expect(await hub(a.user.id).presenceOf([b.user.id])).toEqual({ [b.user.id]: true });
    await hub(a.user.id).deliver({ t: 'online', userId: b.user.id, online: false });
    expect(await hub(a.user.id).presenceOf([b.user.id])).toEqual({ [b.user.id]: false });
  });

  it('learns a friend that was already online from a single ask, then from real announcements', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const sb = await openSocket(b.cookie);

    expect(await hub(a.user.id).presenceOf([b.user.id])).toEqual({ [b.user.id]: true });
    sb.ws.close(1000, 'bye');
    await sb.closed;
    await expect.poll(async () => (await hub(a.user.id).presenceOf([b.user.id]))[b.user.id]).toBe(false);
  });

  it('forgets a cached friend when the friendship ends, so a re-friend starts fresh', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const sb = await openSocket(b.cookie);
    expect(await hub(a.user.id).presenceOf([b.user.id])).toEqual({ [b.user.id]: true }); // cached
    await del(`/api/friends/${b.user.id}`, a.cookie);
    sb.ws.close(1000, 'bye'); // not friends now: no delivery reaches Alice
    await sb.closed;
    await expect
      .poll(async () => (await runInDurableObject(hub(b.user.id), (i) => i.isOnline())) as boolean)
      .toBe(false);
    await befriend(a, b);
    expect(await hub(a.user.id).presenceOf([b.user.id])).toEqual({ [b.user.id]: false });
  });

  it('re-asks a cached entry older than five minutes, but not a fresh one', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b); // Bob has no socket
    const write = (online: boolean, at: number) =>
      runInDurableObject(hub(a.user.id), (_i, state) => {
        state.storage.kv.put(`online:${b.user.id}`, { online, at });
      });

    await write(true, Date.now() - PRESENCE_CACHE_TTL_MS - 1000); // a lost 'offline' delivery
    expect(await hub(a.user.id).presenceOf([b.user.id])).toEqual({ [b.user.id]: false });

    await write(true, Date.now() - 1000); // fresh: trusted, not asked
    expect(await hub(a.user.id).presenceOf([b.user.id])).toEqual({ [b.user.id]: true });

    await runInDurableObject(hub(a.user.id), (_i, state) => {
      state.storage.kv.put(`online:${b.user.id}`, true); // old shape: stale
    });
    expect(await hub(a.user.id).presenceOf([b.user.id])).toEqual({ [b.user.id]: false });
  });

  it("keeps the cache apart from the hub's own announced state", async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const sa = await openSocket(a.cookie);
    await hub(a.user.id).deliver({ t: 'online', userId: b.user.id, online: true });
    const keys = await runInDurableObject(hub(a.user.id), (_i, state) => ({
      own: state.storage.kv.get<boolean>('online'),
      cached: state.storage.kv.get<boolean>(`online:${b.user.id}`),
    }));
    expect(keys).toEqual({ own: true, cached: { online: true, at: expect.any(Number) } });
    sa.ws.close(1000, 'bye');
    await sa.closed;
  });

  it('GET /api/rooms returns the right peer and online state for three rooms', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const c = await signup('Carol');
    const d = await signup('Dave');
    await befriend(a, b);
    await befriend(a, c);
    await befriend(a, d);
    const sc = await openSocket(c.cookie);
    await post(`/api/friends/${d.user.id}/block`, {}, a.cookie); // closed room: never shown online
    const rooms = (await (await get('/api/rooms', a.cookie)).json()) as RoomSummary[];
    const by = new Map(rooms.map((r) => [r.peer!.userId, r.peer!]));
    expect(by.get(b.user.id)).toMatchObject({ username: b.user.username, profileName: 'Bob', online: false });
    expect(by.get(c.user.id)).toMatchObject({ username: c.user.username, profileName: 'Carol', online: true });
    expect(by.get(d.user.id)).toMatchObject({ profileName: 'Dave', online: false });
    sc.ws.close(1000, 'bye');
    await sc.closed;
  });
});
