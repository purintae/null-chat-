import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { hit } from '../../src/worker/auth/ratelimit';
import { generateUsername } from '../../src/worker/auth/username';
import { ORIGIN, post, signup, type Me } from './helpers';

function get(path: string, cookie?: string): Promise<Response> {
  return SELF.fetch(`${ORIGIN}${path}`, { headers: cookie ? { Cookie: cookie } : {} });
}

describe('signup', () => {
  it('signup creates user with derived username and sets session cookie', async () => {
    const res = await post('/api/signup', { profileName: 'Jean Purin' });
    expect(res.status).toBe(201);
    const { user } = (await res.json()) as { user: Me };
    expect(user.username).toMatch(/^jean-[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
    expect(user.profileName).toBe('Jean Purin');
    expect(user.hasPassword).toBe(false);
    expect(res.headers.get('set-cookie')).toMatch(/nc_session=.+HttpOnly; Secure; SameSite=Lax/);
  });

  it('two people named Jean get different usernames', async () => {
    const a = await signup('Jean');
    const b = await signup('Jean');
    expect(a.user.username).not.toBe(b.user.username);
    expect(a.user.username.startsWith('jean-')).toBe(true);
    expect(b.user.username.startsWith('jean-')).toBe(true);
  });

  it('rejects Thai profile name', async () => {
    const res = await post('/api/signup', { profileName: 'จีน' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'not_english' });
  });

  it('GET /api/me without cookie is 401, with cookie returns user', async () => {
    expect((await get('/api/me')).status).toBe(401);
    const { cookie, user } = await signup('Jean');
    const res = await get('/api/me', cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user });
  });

  it('PATCH /api/me changes profileName but not username', async () => {
    const { cookie, user } = await signup('Jean');
    const res = await SELF.fetch(`${ORIGIN}/api/me`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie },
      body: JSON.stringify({ profileName: 'Jean Q' }),
    });
    expect(res.status).toBe(200);
    const me = (await (await get('/api/me', cookie)).json()) as { user: Me };
    expect(me.user.profileName).toBe('Jean Q');
    expect(me.user.username).toBe(user.username);
  });

  it('logout revokes the session (next /api/me is 401)', async () => {
    const { cookie } = await signup('Jean');
    expect((await post('/api/logout', {}, cookie)).status).toBe(200);
    expect((await get('/api/me', cookie)).status).toBe(401);
  });

  it('stores only the SHA-256 of the session token', async () => {
    const { cookie } = await signup('Jean');
    const token = cookie.split('=')[1] ?? '';
    const rows = await env.DB.prepare('SELECT id FROM sessions').all<{ id: string }>();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0]?.id).toMatch(/^[0-9a-f]{64}$/);
    expect(rows.results[0]?.id).not.toBe(token);
  });

  it('POST without matching Origin is 403', async () => {
    const wrong = await SELF.fetch(`${ORIGIN}/api/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.test' },
      body: JSON.stringify({ profileName: 'Jean' }),
    });
    expect(wrong.status).toBe(403);
    const missing = await SELF.fetch(`${ORIGIN}/api/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileName: 'Jean' }),
    });
    expect(missing.status).toBe(403);
  });

  it('6th signup from same IP within an hour is 429', async () => {
    const ip = { 'CF-Connecting-IP': '203.0.113.9' };
    for (let i = 0; i < 5; i++) {
      expect((await post('/api/signup', { profileName: 'Jean' }, undefined, ip)).status).toBe(201);
    }
    expect((await post('/api/signup', { profileName: 'Jean' }, undefined, ip)).status).toBe(429);
    const other = { 'CF-Connecting-IP': '203.0.113.10' };
    expect((await post('/api/signup', { profileName: 'Jean' }, undefined, other)).status).toBe(201);
  });
});

describe('requireSession', () => {
  it('disabled user gets 401', async () => {
    const { cookie, user } = await signup('Jean');
    await env.DB.prepare('UPDATE users SET disabled_at = ? WHERE id = ?')
      .bind(Date.now(), user.id)
      .run();
    expect((await get('/api/me', cookie)).status).toBe(401);
  });

  it('renews last_seen_at and re-issues the cookie when older than 24h', async () => {
    const { cookie } = await signup('Jean');
    const old = Date.now() - 25 * 60 * 60 * 1000;
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ?').bind(old).run();
    const res = await get('/api/me', cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain(cookie);
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    const row = await env.DB.prepare('SELECT last_seen_at FROM sessions').first<{
      last_seen_at: number;
    }>();
    expect(row?.last_seen_at).toBeGreaterThan(old);
  });

  it('does not re-issue the cookie for a fresh session', async () => {
    const { cookie } = await signup('Jean');
    const res = await get('/api/me', cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});

describe('hit (rate limiter)', () => {
  it('allows up to the limit then refuses', async () => {
    expect(await hit(env, 'k', 2, 60)).toBe(true);
    expect(await hit(env, 'k', 2, 60)).toBe(true);
    expect(await hit(env, 'k', 2, 60)).toBe(false);
  });

  it('starts a fresh window once the old one has expired', async () => {
    await env.DB.prepare('INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)')
      .bind('old', Date.now() - 61_000, 99)
      .run();
    expect(await hit(env, 'old', 1, 60)).toBe(true);
  });
});

describe('generateUsername', () => {
  it('re-rolls the suffix on collision', async () => {
    await env.DB.prepare(
      'INSERT INTO users (id, username, profile_name, created_at) VALUES (?, ?, ?, ?)',
    )
      .bind('u1', 'jean-aaaaaa', 'Jean', 1)
      .run();
    const suffixes = ['aaaaaa', 'aaaaaa', 'bbbbbb'];
    const name = await generateUsername(env, 'Jean Purin', () => suffixes.shift() ?? 'zzzzzz');
    expect(name).toBe('jean-bbbbbb');
  });

  it('throws after 5 collisions', async () => {
    await env.DB.prepare(
      'INSERT INTO users (id, username, profile_name, created_at) VALUES (?, ?, ?, ?)',
    )
      .bind('u1', 'jean-aaaaaa', 'Jean', 1)
      .run();
    let calls = 0;
    await expect(
      generateUsername(env, 'Jean', () => {
        calls++;
        return 'aaaaaa';
      }),
    ).rejects.toThrow();
    expect(calls).toBe(5);
  });
});
