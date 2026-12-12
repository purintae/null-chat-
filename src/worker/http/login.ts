import { Hono } from 'hono';
import { v7 as uuidv7 } from 'uuid';
import {
  LOGIN_CODE_PER_IP,
  LOGIN_REQUEST_PER_IP,
  LOGIN_REQUEST_PER_USERNAME,
  LOGIN_REQUEST_TTL_MS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_PER_IP,
  PASSWORD_PER_USERNAME,
  USERNAME_INPUT_MAX,
} from '../../shared/limits';
import { normalizeUsername } from '../../shared/names';
import type { Me } from '../../shared/types';
import { hit } from '../auth/ratelimit';
import { createSession, deviceLabel, sessionCookie, sha256Hex } from '../auth/session';
import type { AppEnv } from '../env';
import { logActivity } from '../friends/service';

export const loginRoutes = new Hono<AppEnv>();

interface UserRow {
  id: string;
  username: string;
  profile_name: string;
  is_admin: number;
  password_hash: string | null;
  avatar_id: string | null;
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
  // Before any rate-limit write: the username becomes part of a stored key.
  if (username.length > USERNAME_INPUT_MAX || password.length > PASSWORD_MAX_LENGTH) {
    return c.json({ error: 'invalid' }, 400);
  }

  // IP first: an over-limit IP must not create a row per username it tries.
  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  if (!(await hit(c.env, `pw:ip:${ip}`, PASSWORD_PER_IP.limit, PASSWORD_PER_IP.windowSec))) {
    return c.json({ error: 'rate_limited' }, 429);
  }
  if (
    !(await hit(c.env, `pw:u:${username}`, PASSWORD_PER_USERNAME.limit, PASSWORD_PER_USERNAME.windowSec))
  ) {
    return c.json({ error: 'rate_limited' }, 429);
  }

  const row = await c.env.DB.prepare(
    `SELECT id, username, profile_name, is_admin, password_hash, avatar_id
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

  const label = deviceLabel(c.req.raw);
  const { token, sessionId } = await createSession(c.env, row.id, label);
  await logActivity(c.env, row.id, {
    kind: 'login.new',
    actorUserId: null,
    refId: sessionId,
    data: { deviceLabel: label, method: 'password' },
  });
  const user: Me = {
    id: row.id,
    username: row.username,
    profileName: row.profile_name,
    isAdmin: row.is_admin === 1,
    hasPassword: true,
    avatarId: row.avatar_id,
  };
  c.header('Set-Cookie', sessionCookie(token), { append: true });
  return c.json({ user });
});

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Constant-time comparison of two equal-length hex digests. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function readUsername(req: Request): Promise<{ username: string; body: Record<string, unknown> } | null> {
  try {
    const b: unknown = await req.json();
    if (typeof b !== 'object' || b === null) return null;
    const body = b as Record<string, unknown>;
    if (typeof body.username !== 'string') return null;
    return { username: normalizeUsername(body.username), body };
  } catch {
    return null;
  }
}

/** Hash stored for an admin login code; bound to the user so equal codes never collide. */
export function loginCodeHash(userId: string, code: string): Promise<string> {
  return sha256Hex(`${userId}:${code}`);
}

loginRoutes.post('/login/request', async (c) => {
  const parsed = await readUsername(c.req.raw);
  if (!parsed) return c.json({ error: 'invalid_body' }, 400);
  const { username } = parsed;
  if (username.length > USERNAME_INPUT_MAX) return c.json({ error: 'invalid' }, 400);

  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  if (!(await hit(c.env, `lreq:ip:${ip}`, LOGIN_REQUEST_PER_IP.limit, LOGIN_REQUEST_PER_IP.windowSec))) {
    return c.json({ error: 'rate_limited' }, 429);
  }
  if (
    !(await hit(
      c.env,
      `lreq:u:${username}`,
      LOGIN_REQUEST_PER_USERNAME.limit,
      LOGIN_REQUEST_PER_USERNAME.windowSec,
    ))
  ) {
    return c.json({ error: 'rate_limited' }, 429);
  }

  const row = await c.env.DB.prepare(
    'SELECT id FROM users WHERE username = ? AND disabled_at IS NULL',
  )
    .bind(username)
    .first<{ id: string }>();

  const requestId = uuidv7();
  const pollSecret = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  const expiresAt = now + LOGIN_REQUEST_TTL_MS;
  const label = deviceLabel(c.req.raw);
  // Unknown usernames get a row too (user_id NULL), so polling looks identical.
  await c.env.DB.prepare(
    `INSERT INTO login_requests
       (id, user_id, poll_secret_hash, device_label, status, created_at, expires_at)
     VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
  )
    .bind(requestId, row?.id ?? null, await sha256Hex(pollSecret), label, now, expiresAt)
    .run();

  if (row) {
    const userId = row.id;
    // After the response: an existing username must answer in the same time as an unknown one
    // (no username-existence oracle), so the hub calls never sit in front of it.
    c.executionCtx.waitUntil(
      (async () => {
        try {
          await c.env.USER_HUB.get(c.env.USER_HUB.idFromName(userId)).deliver({
            t: 'login.request',
            requestId,
            deviceLabel: label,
            expiresAt,
          });
        } catch {
          // Offline or failing hub must not change the response shape.
        }
        await logActivity(c.env, userId, {
          kind: 'login.request',
          actorUserId: null,
          refId: requestId,
          data: { deviceLabel: label, expiresAt },
          createdAt: now,
        });
      })(),
    );
  }
  return c.json({ requestId, pollSecret, expiresAt }, 202);
});

interface RequestRow {
  user_id: string | null;
  poll_secret_hash: string;
  device_label: string;
  status: string;
  expires_at: number;
}

loginRoutes.get('/login/request/:id', async (c) => {
  const expired = () => c.json({ status: 'expired' });
  const secret = c.req.query('secret') ?? '';
  const id = c.req.param('id');
  const row = await c.env.DB.prepare(
    `SELECT user_id, poll_secret_hash, device_label, status, expires_at
       FROM login_requests WHERE id = ?`,
  )
    .bind(id)
    .first<RequestRow>();
  const secretHash = await sha256Hex(secret);
  // Unknown id, wrong secret, claimed and timed-out all answer alike.
  if (!row || !safeEqual(secretHash, row.poll_secret_hash)) return expired();
  if (row.status === 'claimed' || row.expires_at <= Date.now()) return expired();
  if (row.status === 'pending') return c.json({ status: 'pending' });
  if (row.status === 'denied') return c.json({ status: 'denied' });
  if (row.status !== 'approved' || !row.user_id) return expired();

  const claimed = await c.env.DB.prepare(
    `UPDATE login_requests SET status = 'claimed' WHERE id = ? AND status = 'approved'`,
  )
    .bind(id)
    .run();
  if (claimed.meta.changes !== 1) return expired();

  const user = await c.env.DB.prepare('SELECT id FROM users WHERE id = ? AND disabled_at IS NULL')
    .bind(row.user_id)
    .first<{ id: string }>();
  if (!user) return expired();
  const { token } = await createSession(c.env, row.user_id, row.device_label);
  c.header('Set-Cookie', sessionCookie(token), { append: true });
  return c.json({ status: 'approved' });
});

loginRoutes.post('/login/code', async (c) => {
  const parsed = await readUsername(c.req.raw);
  const code = parsed?.body.code;
  if (!parsed || typeof code !== 'string') return c.json({ error: 'invalid_body' }, 400);
  if (parsed.username.length > USERNAME_INPUT_MAX) return c.json({ error: 'invalid' }, 400);

  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  if (!(await hit(c.env, `lcode:ip:${ip}`, LOGIN_CODE_PER_IP.limit, LOGIN_CODE_PER_IP.windowSec))) {
    return c.json({ error: 'rate_limited' }, 429);
  }

  const row = await c.env.DB.prepare(
    `SELECT id, username, profile_name, is_admin, password_hash, avatar_id
       FROM users WHERE username = ? AND disabled_at IS NULL`,
  )
    .bind(parsed.username)
    .first<UserRow>();
  const hash = await loginCodeHash(row?.id ?? '', code.trim());
  if (!row) return c.json({ error: 'invalid' }, 401);

  const used = await c.env.DB.prepare(
    `UPDATE login_codes SET used_at = ?1
      WHERE code_hash = ?2 AND user_id = ?3 AND used_at IS NULL AND expires_at > ?1`,
  )
    .bind(Date.now(), hash, row.id)
    .run();
  if (used.meta.changes !== 1) return c.json({ error: 'invalid' }, 401);

  const label = deviceLabel(c.req.raw);
  const { token, sessionId } = await createSession(c.env, row.id, label);
  await logActivity(c.env, row.id, {
    kind: 'login.new',
    actorUserId: null,
    refId: sessionId,
    data: { deviceLabel: label, method: 'admin_code' },
  });
  const user: Me = {
    id: row.id,
    username: row.username,
    profileName: row.profile_name,
    isAdmin: row.is_admin === 1,
    hasPassword: row.password_hash !== null,
    avatarId: row.avatar_id,
  };
  c.header('Set-Cookie', sessionCookie(token), { append: true });
  return c.json({ user });
});
