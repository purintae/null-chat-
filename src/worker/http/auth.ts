import { Hono } from 'hono';
import { v7 as uuidv7 } from 'uuid';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, SIGNUP_PER_IP } from '../../shared/limits';
import { validateProfileName } from '../../shared/names';
import type { Me } from '../../shared/types';
import { hit } from '../auth/ratelimit';
import {
  clearSessionCookie,
  createSession,
  deviceLabel,
  kickSessions,
  readSessionToken,
  requireSession,
  sessionCookie,
  sha256Hex,
} from '../auth/session';
import { generateUsername } from '../auth/username';
import type { AppEnv } from '../env';
import { removeAvatar, setAvatar } from '../files/service';
import { notifyRelated } from '../friends/service';

export const authRoutes = new Hono<AppEnv>();

async function readProfileName(req: Request): Promise<string | null> {
  try {
    const body: unknown = await req.json();
    if (typeof body === 'object' && body !== null && 'profileName' in body) {
      const { profileName } = body as { profileName: unknown };
      if (typeof profileName === 'string') return profileName;
    }
  } catch {
    // fall through: unparseable body
  }
  return null;
}

authRoutes.post('/signup', async (c) => {
  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  if (!(await hit(c.env, `signup:${ip}`, SIGNUP_PER_IP.limit, SIGNUP_PER_IP.windowSec))) {
    return c.json({ error: 'rate_limited' }, 429);
  }

  const raw = await readProfileName(c.req.raw);
  if (raw === null) return c.json({ error: 'invalid_body' }, 400);
  const name = validateProfileName(raw);
  if (!name.ok) return c.json({ error: name.error }, 400);

  const id = uuidv7();
  const now = Date.now();
  let username = '';
  for (let attempt = 0; ; attempt++) {
    username = await generateUsername(c.env, name.value);
    try {
      await c.env.DB.prepare(
        'INSERT INTO users (id, username, profile_name, created_at) VALUES (?, ?, ?, ?)',
      )
        .bind(id, username, name.value, now)
        .run();
      break;
    } catch (err) {
      // A concurrent signup took the same username between SELECT and INSERT.
      if (attempt < 2 && String(err).includes('UNIQUE')) continue;
      throw err;
    }
  }

  const { token } = await createSession(c.env, id, deviceLabel(c.req.raw));
  const user: Me = {
    id,
    username,
    profileName: name.value,
    isAdmin: false,
    hasPassword: false,
    avatarId: null,
  };
  c.header('Set-Cookie', sessionCookie(token), { append: true });
  return c.json({ user }, 201);
});

authRoutes.get('/me', requireSession, (c) => c.json({ user: c.get('user') }));

authRoutes.patch('/me', requireSession, async (c) => {
  const raw = await readProfileName(c.req.raw);
  if (raw === null) return c.json({ error: 'invalid_body' }, 400);
  const name = validateProfileName(raw);
  if (!name.ok) return c.json({ error: name.error }, 400);
  const user = c.get('user');
  await c.env.DB.prepare('UPDATE users SET profile_name = ? WHERE id = ?')
    .bind(name.value, user.id)
    .run();
  return c.json({ user: { ...user, profileName: name.value } });
});

/**
 * My profile photo: the body is the image (JPEG, PNG or WebP, at most `THUMB_MAX_BYTES`). It replaces the one I had.
 * Everyone I have a relationship with is told, so their lists show it.
 */
authRoutes.put('/me/avatar', requireSession, async (c) => {
  const me = c.get('user').id;
  const r = await setAvatar(c.env, me, c.req.raw);
  if (!r.ok) return c.json({ error: r.error }, r.status);
  await notifyRelated(c.env, me, { t: 'friends.changed' });
  return c.json({ avatarId: r.avatarId });
});

/** No profile photo. 204 also when there was none. */
authRoutes.delete('/me/avatar', requireSession, async (c) => {
  const me = c.get('user').id;
  if (await removeAvatar(c.env, me)) await notifyRelated(c.env, me, { t: 'friends.changed' });
  return c.body(null, 204);
});

/**
 * Signs this device out. Not behind requireSession, so a retry after a revoke
 * that committed but failed to kick still kicks (the token names the session).
 */
authRoutes.post('/logout', async (c) => {
  c.header('Set-Cookie', clearSessionCookie(), { append: true });
  const token = readSessionToken(c.req.raw);
  if (!token) return c.json({ error: 'unauthorized' }, 401);
  const sessionId = await sha256Hex(token);
  const row = await c.env.DB.prepare('SELECT user_id FROM sessions WHERE id = ?')
    .bind(sessionId)
    .first<{ user_id: string }>();
  if (!row) return c.json({ error: 'unauthorized' }, 401);
  await c.env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
    .bind(Date.now(), sessionId)
    .run();
  await kickSessions(c.env, row.user_id, [sessionId]);
  return c.json({ ok: true });
});

authRoutes.post('/me/password', requireSession, async (c) => {
  let password = '';
  let logoutOthers = false;
  try {
    const b = (await c.req.json()) as { password?: unknown; logoutOthers?: unknown };
    if (typeof b.password !== 'string') return c.json({ error: 'invalid_body' }, 400);
    password = b.password;
    logoutOthers = b.logoutOthers === true;
  } catch {
    return c.json({ error: 'invalid_body' }, 400);
  }
  if (password.length < PASSWORD_MIN_LENGTH) return c.json({ error: 'too_short' }, 400);
  if (password.length > PASSWORD_MAX_LENGTH) return c.json({ error: 'too_long' }, 400);

  const user = c.get('user');
  const hub = c.env.USER_HUB.get(c.env.USER_HUB.idFromName(user.id));
  const hash = await hub.hashPassword(password);
  await c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, user.id).run();
  if (logoutOthers) {
    await c.env.DB.prepare(
      'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL',
    )
      .bind(Date.now(), user.id, c.get('sessionId'))
      .run();
    // Every revoked one, not only those revoked just now, so a retry still kicks.
    // Never a live session: one signed in meanwhile must not be refused by the hub.
    const { results } = await c.env.DB.prepare(
      'SELECT id FROM sessions WHERE user_id = ? AND id != ? AND revoked_at IS NOT NULL',
    )
      .bind(user.id, c.get('sessionId'))
      .all<{ id: string }>();
    await kickSessions(c.env, user.id, results.map((r) => r.id));
  }
  return c.body(null, 204);
});
