import { createMiddleware } from 'hono/factory';
import type { Me } from '../../shared/types';
import type { AppEnv, Env } from '../env';

export const SESSION_COOKIE = 'nc_session';
const COOKIE_MAX_AGE = 34_560_000; // 400 days, seconds
const RENEW_AFTER_MS = 24 * 60 * 60 * 1000;

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** New session: the token goes to the client, only its SHA-256 goes to D1. */
export async function createSession(
  env: Env,
  userId: string,
  deviceLabel: string,
): Promise<{ token: string; sessionId: string }> {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const sessionId = await sha256Hex(token);
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO sessions (id, user_id, device_label, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(sessionId, userId, deviceLabel, now, now)
    .run();
  return { token, sessionId };
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${COOKIE_MAX_AGE}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

/** Reads the session token out of the Cookie header. */
export function readSessionToken(req: Request): string | null {
  const header = req.headers.get('Cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === SESSION_COOKIE) {
      return part.slice(eq + 1).trim() || null;
    }
  }
  return null;
}

interface SessionRow {
  id: string;
  username: string;
  profile_name: string;
  is_admin: number;
  has_password: number;
  last_seen_at: number;
}

export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  const token = readSessionToken(c.req.raw);
  if (!token) return c.json({ error: 'unauthorized' }, 401);
  const sessionId = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT u.id AS id, u.username, u.profile_name, u.is_admin,
            (u.password_hash IS NOT NULL) AS has_password, s.last_seen_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.revoked_at IS NULL AND u.disabled_at IS NULL`,
  )
    .bind(sessionId)
    .first<SessionRow>();
  if (!row) return c.json({ error: 'unauthorized' }, 401);

  const now = Date.now();
  if (now - row.last_seen_at > RENEW_AFTER_MS) {
    await c.env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?')
      .bind(now, sessionId)
      .run();
    c.header('Set-Cookie', sessionCookie(token), { append: true });
  }

  const user: Me = {
    id: row.id,
    username: row.username,
    profileName: row.profile_name,
    isAdmin: row.is_admin === 1,
    hasPassword: row.has_password === 1,
  };
  c.set('user', user);
  c.set('sessionId', sessionId);
  await next();
});

const hub = (env: Env, userId: string) => env.USER_HUB.get(env.USER_HUB.idFromName(userId));

/**
 * Closes the sockets of sessions D1 has ALREADY revoked (never pass a live one:
 * the hub refuses those ids for good). The revoke has committed, so a failing
 * hub must not fail the request; one retry covers a transient RPC error.
 */
export async function kickSessions(env: Env, userId: string, sessionIds: string[]): Promise<void> {
  if (sessionIds.length === 0) return;
  await twice(() => hub(env, userId).kickSessions(sessionIds), 'kickSessions');
}

/** Same as kickSessions, for every session of a disabled or deleted account. */
export async function kickAll(env: Env, userId: string): Promise<void> {
  await twice(() => hub(env, userId).kickAll(), 'kickAll');
}

async function twice(fn: () => Promise<void>, label: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await fn();
      return;
    } catch (err) {
      if (attempt >= 2) {
        console.error(`${label} failed`, err);
        return;
      }
    }
  }
}

/** Short device name from a User-Agent, e.g. "iPhone · Safari". */
export function deviceLabel(req: Request): string {
  const ua = req.headers.get('User-Agent') ?? '';
  let os = 'Unknown device';
  if (/iPhone/.test(ua)) os = 'iPhone';
  else if (/iPad/.test(ua)) os = 'iPad';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/.test(ua)) os = 'Mac';
  else if (/Linux/.test(ua)) os = 'Linux';

  let browser = '';
  if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/Firefox\/|FxiOS/.test(ua)) browser = 'Firefox';
  else if (/Chrome\/|CriOS/.test(ua)) browser = 'Chrome';
  else if (/Safari\//.test(ua)) browser = 'Safari';

  return browser ? `${os} · ${browser}` : os;
}
