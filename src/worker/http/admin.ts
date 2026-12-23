import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { LOGIN_CODE_TTL_MS } from '../../shared/limits';
import { normalizeUsername } from '../../shared/names';
import { kickAll, requireSession } from '../auth/session';
import type { AppEnv } from '../env';
import { deleteUserFiles, storageLimits, storageUsed } from '../files/service';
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
    'SELECT id, username, profile_name, avatar_id, disabled_at FROM users WHERE username = ?',
  )
    .bind(normalizeUsername(c.req.param('username')))
    .first<{ id: string; username: string; profile_name: string; avatar_id: string | null; disabled_at: number | null }>();
  if (!row) return c.json({ error: 'not_found' }, 404);
  return c.json({
    id: row.id,
    username: row.username,
    profileName: row.profile_name,
    avatarId: row.avatar_id,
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
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET disabled_at = COALESCE(disabled_at, ?) WHERE id = ?').bind(now, id),
    c.env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(now, id),
  ]);
  // Idempotent: a retry kicks again. Also refuses any upgrade that raced the disable.
  await kickAll(c.env, id);
  return c.body(null, 204);
});

/**
 * Deletes the account. Chat history lives in the ChatRoom DOs and keeps the
 * user id (shown as "deleted account"); direct rooms stay readable but nobody can send in them.
 */
adminRoutes.delete('/admin/users/:id', requireSession, requireAdmin, async (c) => {
  const id = c.req.param('id');
  if (id === c.get('user').id) return c.json({ error: 'cannot_delete_self' }, 400);
  const found = await c.env.DB.prepare('SELECT id FROM users WHERE id = ?')
    .bind(id)
    .first<{ id: string }>();
  if (!found) return c.json({ error: 'not_found' }, 404);

  const [members, peers] = await Promise.all([
    // Who may no longer send: they in every room, and in a direct room the friend too (as when unfriending).
    c.env.DB.prepare(
      `SELECT m.room_id, m.user_id FROM room_members m JOIN rooms r ON r.id = m.room_id
        WHERE m.room_id IN (SELECT room_id FROM room_members WHERE user_id = ?1)
          AND (m.user_id = ?1 OR r.kind = 'direct')`,
    )
      .bind(id)
      .all<{ room_id: string; user_id: string }>(),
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
    c.env.DB.prepare('DELETE FROM user_blocks WHERE blocker_id = ?1 OR blocked_id = ?1').bind(id),
    c.env.DB.prepare('DELETE FROM room_members WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM login_codes WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM login_requests WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ]);

  // D1 has committed; the rest is best effort.
  await Promise.allSettled([
    kickAll(c.env, id),
    ...members.results.map((m) =>
      c.env.CHAT_ROOM.get(c.env.CHAT_ROOM.idFromName(m.room_id)).setCanSend(m.user_id, false),
    ),
    deleteUserFiles(c.env, id).catch((err) => {
      console.error(JSON.stringify({ event: 'delete-user-files-failed', error: String(err) }));
    }),
  ]);
  // Last: friends drop their copies of the files on this news, and must not fetch one that is still there.
  await notify(c.env, peers.results.map((p) => p.peer_id), { t: 'friends.changed' });
  return c.body(null, 204);
});

/** Storage in use (counted from D1) and the two caps in force. */
adminRoutes.get('/admin/storage', requireSession, requireAdmin, async (c) => {
  const { warnBytes, blockBytes } = storageLimits(c.env);
  return c.json({ usedBytes: await storageUsed(c.env), warnBytes, blockBytes });
});
