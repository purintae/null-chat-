import { createExecutionContext, createScheduledController, env, runInDurableObject, waitOnExecutionContext } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { SESSION_IDLE_REVOKE_MS } from '../../src/shared/limits';
import { runDailyCleanup } from '../../src/worker/cron';
import worker from '../../src/worker/index';
import type { UserHub } from '../../src/worker/do/userhub';
import { openSocket, signup } from './helpers';

const DAY = 24 * 60 * 60 * 1000;
const MIN = 60 * 1000;
const now = Date.now();

const count = async (table: string) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

async function seedExpired(userId: string): Promise<void> {
  const ins = (sql: string, ...v: unknown[]) => env.DB.prepare(sql).bind(...v);
  await env.DB.batch([
    ins('INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)', 'old', now - 2 * DAY),
    ins('INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)', 'live', now - 10 * MIN),
    ins('INSERT INTO login_requests (id, poll_secret_hash, device_label, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', 'r-old', 'h', 'd', 'pending', 0, now - 2 * DAY),
    ins('INSERT INTO login_requests (id, poll_secret_hash, device_label, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', 'r-live', 'h', 'd', 'pending', 0, now + MIN),
    ins('INSERT INTO login_codes (code_hash, user_id, created_by, expires_at, used_at) VALUES (?, ?, ?, ?, ?)', 'c-used', userId, userId, now + MIN, now - 2 * DAY),
    ins('INSERT INTO login_codes (code_hash, user_id, created_by, expires_at, used_at) VALUES (?, ?, ?, ?, ?)', 'c-live', userId, userId, now + MIN, null),
    ins('INSERT INTO sessions (id, user_id, device_label, created_at, last_seen_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?)', 's-revoked-old', userId, 'd', 0, 0, now - 31 * DAY),
    ins('INSERT INTO sessions (id, user_id, device_label, created_at, last_seen_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?)', 's-revoked-new', userId, 'd', 0, 0, now - DAY),
  ]);
}

describe('runDailyCleanup', () => {
  it('deletes expired rate-limit windows, old login rows and revoked sessions, and keeps live ones', async () => {
    const { user } = await signup('Jean');
    await seedExpired(user.id);
    const sessionsBefore = await count('sessions');

    const r = await runDailyCleanup(env, now);

    expect(r).toMatchObject({ rateLimits: 1, loginRequests: 1, loginCodes: 1, revokedSessions: 1, idleSessions: 0, orphanUploads: 0 });
    const keys = (await env.DB.prepare('SELECT key FROM rate_limits').all<{ key: string }>()).results.map((x) => x.key);
    expect(keys).toContain('live');
    expect(keys).not.toContain('old');
    expect((await env.DB.prepare('SELECT id FROM login_requests').all<{ id: string }>()).results.map((x) => x.id)).toEqual(['r-live']);
    expect((await env.DB.prepare('SELECT code_hash FROM login_codes').all<{ code_hash: string }>()).results.map((x) => x.code_hash)).toEqual(['c-live']);
    expect(await count('sessions')).toBe(sessionsBefore - 1);
    expect(await env.DB.prepare("SELECT id FROM sessions WHERE id = 's-revoked-new'").first()).not.toBeNull();
  });

  it('revokes sessions idle for more than 400 days and kicks their sockets', async () => {
    const { cookie, user } = await signup('Jean');
    const sock = await openSocket(cookie);
    const sid = (await env.DB.prepare('SELECT id FROM sessions WHERE user_id = ?').bind(user.id).first<{ id: string }>())!.id;
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').bind(now - SESSION_IDLE_REVOKE_MS - DAY, sid).run();
    // A second, recently used session stays valid.
    await env.DB.prepare('INSERT INTO sessions (id, user_id, device_label, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').bind('s-fresh', user.id, 'd', 0, now - DAY).run();

    const r = await runDailyCleanup(env, now);

    expect(r.idleSessions).toBe(1);
    const row = await env.DB.prepare('SELECT revoked_at FROM sessions WHERE id = ?').bind(sid).first<{ revoked_at: number | null }>();
    expect(row!.revoked_at).toBe(now);
    expect((await env.DB.prepare("SELECT revoked_at FROM sessions WHERE id = 's-fresh'").first<{ revoked_at: number | null }>())!.revoked_at).toBeNull();
    expect((await sock.closed).code).toBe(4001);
  });

  it('runs from the scheduled handler', async () => {
    const { user } = await signup('Jean');
    await seedExpired(user.id);
    const ctx = createExecutionContext();
    await worker.scheduled!(createScheduledController({ scheduledTime: new Date(now), cron: '17 20 * * *' }), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(await env.DB.prepare("SELECT key FROM rate_limits WHERE key = 'old'").first()).toBeNull();
    expect(await env.DB.prepare("SELECT key FROM rate_limits WHERE key = 'live'").first()).not.toBeNull();
  });
});

describe('UserHub revoked key pruning', () => {
  it('drops revoked keys older than 400 days when a new socket arrives, keeps the rest', async () => {
    const { cookie, user } = await signup('Jean');
    const stub = env.USER_HUB.get(env.USER_HUB.idFromName(user.id));
    await runInDurableObject(stub, (_i: UserHub, state) => {
      state.storage.kv.put('revoked:ancient', Date.now() - SESSION_IDLE_REVOKE_MS - DAY);
      state.storage.kv.put('revoked:recent', Date.now() - DAY);
    });
    await openSocket(cookie);
    const keys = await runInDurableObject(stub, (_i: UserHub, state) => [...state.storage.kv.list({ prefix: 'revoked:' })].map(([k]) => k));
    expect(keys).toEqual(['revoked:recent']);
  });
});
