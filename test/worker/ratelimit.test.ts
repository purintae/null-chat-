import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOGIN_REQUEST_PER_IP, PASSWORD_PER_IP } from '../../src/shared/limits';
import { hit, pruneExpired } from '../../src/worker/auth/ratelimit';
import { post, signup } from './helpers';

const DAY_MS = 24 * 60 * 60 * 1000;

async function keys(): Promise<string[]> {
  const { results } = await env.DB.prepare('SELECT key FROM rate_limits ORDER BY key').all<{ key: string }>();
  return results.map((r) => r.key);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('input caps run before any rate-limit write', () => {
  const long = `a${'b'.repeat(64)}`; // 65 chars

  it('a 65-char username is 400 and writes no rate_limits row on every login route', async () => {
    for (const [path, body] of [
      ['/api/login/password', { username: long, password: 'longenough' }],
      ['/api/login/request', { username: long }],
      ['/api/login/code', { username: long, code: '12345678' }],
    ] as const) {
      const res = await post(path, body);
      expect(res.status, path).toBe(400);
      expect(await res.json(), path).toEqual({ error: 'invalid' });
    }
    expect(await keys()).toEqual([]);
  });

  it('a 65-char username in a friend request is 400 and writes no rate_limits row', async () => {
    const { cookie } = await signup('Jean');
    const res = await post('/api/friends/requests', { username: long }, cookie);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid' });
    expect(await keys()).toEqual(['signup:unknown']); // from signing up, nothing from the request
  });

  it('the cap counts after trimming: 64 chars plus spaces is fine', async () => {
    const res = await post('/api/login/request', { username: `  ${'c'.repeat(64)}  ` });
    expect(res.status).toBe(202);
  });

  it('a 257-char password is 400 on login and too_long on set-password', async () => {
    const pw = 'p'.repeat(257);
    const login = await post('/api/login/password', { username: 'jean-abcdef', password: pw });
    expect(login.status).toBe(400);
    expect(await login.json()).toEqual({ error: 'invalid' });
    expect(await keys()).toEqual([]);
    const { cookie } = await signup('Jean');
    const set = await post('/api/me/password', { password: pw, logoutOthers: false }, cookie);
    expect(set.status).toBe(400);
    expect(await set.json()).toEqual({ error: 'too_long' });
  });
});

describe('per-IP limit first', () => {
  it('password login over the IP limit is 429 without touching the username key', async () => {
    await env.DB.prepare('INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)')
      .bind('pw:ip:unknown', Date.now(), PASSWORD_PER_IP.limit)
      .run();
    const res = await post('/api/login/password', { username: 'jean-abcdef', password: 'longenough' });
    expect(res.status).toBe(429);
    expect(await keys()).toEqual(['pw:ip:unknown']);
  });

  it('login request over the IP limit is 429 without touching the username key', async () => {
    await env.DB.prepare('INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)')
      .bind('lreq:ip:unknown', Date.now(), LOGIN_REQUEST_PER_IP.limit)
      .run();
    const res = await post('/api/login/request', { username: 'jean-abcdef' });
    expect(res.status).toBe(429);
    expect(await keys()).toEqual(['lreq:ip:unknown']);
  });
});

describe('pruning', () => {
  async function seed(now: number): Promise<void> {
    const old = now - DAY_MS - 1000;
    await env.DB.batch([
      env.DB.prepare('INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1), (?, ?, 1)').bind(
        'old',
        old,
        'fresh',
        now,
      ),
      env.DB.prepare(
        `INSERT INTO login_requests (id, user_id, poll_secret_hash, device_label, status, created_at, expires_at)
         VALUES ('old', NULL, 'h', 'd', 'pending', ?1, ?1), ('fresh', NULL, 'h', 'd', 'pending', ?2, ?2)`,
      ).bind(old, now),
      env.DB.prepare(
        `INSERT INTO login_codes (code_hash, user_id, created_by, expires_at)
         VALUES ('old', 'u', 'a', ?1), ('fresh', 'u', 'a', ?2)`,
      ).bind(old, now),
    ]);
  }

  async function ids(): Promise<string[][]> {
    const one = async (sql: string) => (await env.DB.prepare(sql).all<{ k: string }>()).results.map((r) => r.k);
    return [
      await one('SELECT key AS k FROM rate_limits ORDER BY k'),
      await one('SELECT id AS k FROM login_requests ORDER BY k'),
      await one('SELECT code_hash AS k FROM login_codes ORDER BY k'),
    ];
  }

  it('deletes rate-limit windows, login requests and login codes older than a day', async () => {
    const now = Date.now();
    await seed(now);
    await pruneExpired(env, now);
    expect(await ids()).toEqual([['fresh'], ['fresh'], ['fresh']]);
  });

  it('hit() runs the pruning now and then (1 in 100)', async () => {
    const now = Date.now();
    await seed(now);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    await hit(env, 'k1', 10, 60);
    expect((await ids())[0]).toEqual(['fresh', 'k1', 'old']);
    vi.spyOn(Math, 'random').mockReturnValue(0.001);
    await hit(env, 'k2', 10, 60);
    expect(await ids()).toEqual([['fresh', 'k1', 'k2'], ['fresh'], ['fresh']]);
  });
});
