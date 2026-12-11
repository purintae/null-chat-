import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { LOGIN_CODE_TTL_MS } from '../../shared/limits';
import { normalizeUsername } from '../../shared/names';
import { requireSession } from '../auth/session';
import type { AppEnv } from '../env';
import { notify } from '../friends/service';
import { loginCodeHash } from './login';

export const adminRoutes = new Hono<AppEnv>();

const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get('user').isAdmin) return c.json({ error: 'forbidden' }, 403);
  await next();
});

/** 8 uniformly random digits (rejection sampling, no modulo bias). */
function randomCode(): string {
  const limit = Math.floor(0x1_0000_0000 / 1e8) * 1e8;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const n = buf[0] ?? 0;
    if (n < limit) return String(n % 1e8).padStart(8, '0');
  }
}

adminRoutes.post('/admin/login-codes', requireSession, requireAdmin, async (c) => {
  let username = '';
  try {
    const b = (await c.req.json()) as { username?: unknown };
    if (typeof b.username !== 'string') return c.json({ error: 'invalid_body' }, 400);
    username = normalizeUsername(b.username);
  } catch {
    return c.json({ error: 'invalid_body' }, 400);
  }
  const target = await c.env.DB.prepare(
    'SELECT id FROM users WHERE username = ? AND disabled_at IS NULL',
  )
    .bind(username)
    .first<{ id: string }>();
  if (!target) return c.json({ error: 'not_found' }, 404);

  const code = randomCode();
  const expiresAt = Date.now() + LOGIN_CODE_TTL_MS;
  await c.env.DB.prepare(
    'INSERT INTO login_codes (code_hash, user_id, created_by, expires_at) VALUES (?, ?, ?, ?)',
  )
    .bind(await loginCodeHash(target.id, code), target.id, c.get('user').id, expiresAt)
    .run();
  return c.json({ code, expiresAt });
});

adminRoutes.get('/admin/users/by-username/:username', requireSession, requireAdmin, async (c) => {
  const row = await c.env.DB.prepare(
    'SELECT id, username, profile_name, disabled_at FROM users WHERE username = ?',
  )
    .bind(normalizeUsername(c.req.param('username')))
    .first<{ id: string; username: string; profile_name: string; disabled_at: number | null }>();
  if (!row) return c.json({ error: 'not_found' }, 404);
  return c.json({
    id: row.id,
    username: row.username,
    profileName: row.profile_name,
    disabledAt: row.disabled_at,
  });
});

adminRoutes.post('/admin/users/:id/disable', requireSession, requireAdmin, async (c) => {
  const id = c.req.param('id');
  if (id === c.get('user').id) return c.json({ error: 'cannot_disable_self' }, 400);
  const found = await c.env.DB.prepare('SELECT id FROM users WHERE id = ?')
    .bind(id)
    .first<{ id: string }>();
  if (!found) return c.json({ error: 'not_found' }, 404);

  const now = Date.now();
  const { results } = await c.env.DB.prepare(
    'SELECT id FROM sessions WHERE user_id = ? AND revoked_at IS NULL',
  )
    .bind(id)
    .all<{ id: string }>();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET disabled_at = COALESCE(disabled_at, ?) WHERE id = ?').bind(now, id),
    c.env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(now, id),
  ]);
  try {
    await c.env.USER_HUB.get(c.env.USER_HUB.idFromName(id)).kickSessions(results.map((r) => r.id));
  } catch {
    // The revoke has committed; sockets will fail on their next request anyway.
  }
  return c.body(null, 204);
});

/**
 * Deletes the account. Chat history lives in the ChatRoom DOs and keeps the
 * user id (shown as "deleted account"); rooms stay readable but closed to them.
 */
adminRoutes.delete('/admin/users/:id', requireSession, requireAdmin, async (c) => {
  const id = c.req.param('id');
  if (id === c.get('user').id) return c.json({ error: 'cannot_delete_self' }, 400);
  const found = await c.env.DB.prepare('SELECT id FROM users WHERE id = ?')
    .bind(id)
    .first<{ id: string }>();
  if (!found) return c.json({ error: 'not_found' }, 404);

  const [sessions, rooms, peers] = await Promise.all([
    c.env.DB.prepare('SELECT id FROM sessions WHERE user_id = ?').bind(id).all<{ id: string }>(),
    c.env.DB.prepare('SELECT room_id FROM room_members WHERE user_id = ?').bind(id).all<{ room_id: string }>(),
    c.env.DB.prepare(
      `SELECT CASE WHEN user_a = ?1 THEN user_b ELSE user_a END AS peer_id
         FROM relationships WHERE user_a = ?1 OR user_b = ?1`,
    )
      .bind(id)
      .all<{ peer_id: string }>(),
  ]);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM relationships WHERE user_a = ?1 OR user_b = ?1').bind(id),
    c.env.DB.prepare('DELETE FROM room_members WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM login_codes WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM login_requests WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ]);

  // D1 has committed; the rest is best effort.
  await Promise.allSettled([
    c.env.USER_HUB.get(c.env.USER_HUB.idFromName(id)).kickSessions(sessions.results.map((r) => r.id)),
    ...rooms.results.map((r) =>
      c.env.CHAT_ROOM.get(c.env.CHAT_ROOM.idFromName(r.room_id)).setCanSend(id, false),
    ),
    notify(c.env, peers.results.map((p) => p.peer_id), { t: 'friends.changed' }),
  ]);
  return c.body(null, 204);
});
