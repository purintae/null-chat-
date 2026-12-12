import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { del, get, post, signup } from './helpers';

type U = Awaited<ReturnType<typeof signup>>;

const blockedIds = async (u: U): Promise<string[]> => {
  const body = (await (await get('/api/friends', u.cookie)).json()) as { blocked: { userId: string }[] };
  return body.blocked.map((p) => p.userId);
};
const block = (me: U, other: U) => post(`/api/friends/${other.user.id}/block`, {}, me.cookie);
const unblock = (me: U, other: U) => del(`/api/friends/${other.user.id}/block`, me.cookie);
const rels = async () =>
  (await env.DB.prepare('SELECT status, blocked_by FROM relationships').all<{ status: string; blocked_by: string | null }>())
    .results;

describe('per-user blocks', () => {
  it('blocking someone who already blocked me is stored and survives their unblock', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    expect((await block(b, a)).status).toBe(200);
    expect((await block(a, b)).status).toBe(200);
    expect(await blockedIds(a)).toEqual([b.user.id]);

    // Bob lifts his block: Alice's still holds, so the room stays closed.
    expect((await unblock(b, a)).status).toBe(200);
    expect(await rels()).toEqual([{ status: 'blocked', blocked_by: a.user.id }]);
    expect(await blockedIds(a)).toEqual([b.user.id]);
    expect(await blockedIds(b)).toEqual([]);

    // Alice lifts hers: nothing is left.
    expect((await unblock(a, b)).status).toBe(200);
    expect(await rels()).toEqual([]);
    expect(await blockedIds(a)).toEqual([]);
    // Lifting a block I do not hold is still 404.
    expect((await unblock(a, b)).status).toBe(404);
  });

  it('a block that existed before migration 0003 is in user_blocks and can be lifted from the app', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const c = await signup('Carol');
    const [x, y] = a.user.id < b.user.id ? [a.user.id, b.user.id] : [b.user.id, a.user.id];
    const [p, q] = a.user.id < c.user.id ? [a.user.id, c.user.id] : [c.user.id, a.user.id];
    // Written the old way: only relationships, plus one blocked row nobody can be blamed for.
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO relationships (user_a, user_b, status, blocked_by, created_at, updated_at) VALUES (?, ?, 'blocked', ?, 5, 7)",
      ).bind(x, y, a.user.id),
      env.DB.prepare(
        "INSERT INTO relationships (user_a, user_b, status, blocked_by, created_at, updated_at) VALUES (?, ?, 'blocked', NULL, 5, 7)",
      ).bind(p, q),
      // A blocker who is not even in the pair is not a block of either: not copied.
      env.DB.prepare(
        "INSERT INTO relationships (user_a, user_b, status, blocked_by, created_at, updated_at) VALUES ('u1', 'u2', 'blocked', 'u3', 5, 7)",
      ),
    ]);
    expect(await blockedIds(a)).toEqual([]);

    // Run the migration's own copy statement(s), as the migration did on prod.
    const migration = (env.TEST_MIGRATIONS as { name: string; queries: string[] }[]).find((m) =>
      m.name.includes('0003_user_blocks'),
    );
    expect(migration).toBeDefined();
    for (const sql of migration!.queries.filter((s) => /INSERT INTO user_blocks/i.test(s))) {
      await env.DB.prepare(sql).run();
    }
    const rows = await env.DB.prepare('SELECT blocker_id, blocked_id, created_at FROM user_blocks').all();
    expect(rows.results).toEqual([{ blocker_id: a.user.id, blocked_id: b.user.id, created_at: 7 }]);

    expect(await blockedIds(a)).toEqual([b.user.id]);
    expect((await unblock(a, b)).status).toBe(200);
    expect(await blockedIds(a)).toEqual([]);
    expect((await env.DB.prepare('SELECT * FROM relationships WHERE blocked_by IS NULL').all()).results).toHaveLength(1);
  });
});
