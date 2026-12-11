import { Hono } from 'hono';
import { PASSWORD_PER_IP, PASSWORD_PER_USERNAME } from '../../shared/limits';
import { normalizeUsername } from '../../shared/names';
import type { Me } from '../../shared/types';
import { hit } from '../auth/ratelimit';
import { createSession, deviceLabel, sessionCookie } from '../auth/session';
import type { AppEnv } from '../env';

export const loginRoutes = new Hono<AppEnv>();

interface UserRow {
  id: string;
  username: string;
  profile_name: string;
  is_admin: number;
  password_hash: string | null;
}

loginRoutes.post('/login/password', async (c) => {
  let username = '';
  let password = '';
  try {
    const b = (await c.req.json()) as { username?: unknown; password?: unknown };
    if (typeof b.username !== 'string' || typeof b.password !== 'string') {
      return c.json({ error: 'invalid_body' }, 400);
    }
    username = normalizeUsername(b.username);
    password = b.password;
  } catch {
    return c.json({ error: 'invalid_body' }, 400);
  }

  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  const okUser = await hit(
    c.env,
    `pw:u:${username}`,
    PASSWORD_PER_USERNAME.limit,
    PASSWORD_PER_USERNAME.windowSec,
  );
  const okIp = await hit(c.env, `pw:ip:${ip}`, PASSWORD_PER_IP.limit, PASSWORD_PER_IP.windowSec);
  if (!okUser || !okIp) return c.json({ error: 'rate_limited' }, 429);

  const row = await c.env.DB.prepare(
    `SELECT id, username, profile_name, is_admin, password_hash
       FROM users WHERE username = ? AND disabled_at IS NULL`,
  )
    .bind(username)
    .first<UserRow>();

  let valid = false;
  if (row?.password_hash) {
    const hub = c.env.USER_HUB.get(c.env.USER_HUB.idFromName(row.id));
    valid = await hub.verifyPassword(password, row.password_hash);
  } else {
    // Same PBKDF2 cost as a real check, so timing does not reveal the account state.
    await c.env.USER_HUB.get(c.env.USER_HUB.idFromName('__dummy__')).verifyDummy(password);
  }
  if (!row || !valid) return c.json({ error: 'invalid' }, 401);

  const { token } = await createSession(c.env, row.id, deviceLabel(c.req.raw));
  const user: Me = {
    id: row.id,
    username: row.username,
    profileName: row.profile_name,
    isAdmin: row.is_admin === 1,
    hasPassword: true,
  };
  c.header('Set-Cookie', sessionCookie(token), { append: true });
  return c.json({ user });
});
