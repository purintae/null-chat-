import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { LOGIN_CODE_TTL_MS } from '../../shared/limits';
import { normalizeUsername } from '../../shared/names';
import { requireSession } from '../auth/session';
import type { AppEnv } from '../env';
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
