import { cleanForwards } from './forward';
import { SESSION_IDLE_REVOKE_MS } from '../shared/limits';
import type { Env } from './env';
import { deleteOrphanUploads } from './files/service';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Rows are kept this long past their expiry (every rate-limit window is at most an hour). */
const EXPIRED_KEEP_MS = DAY_MS;
/** A revoked session row is kept this long before it is deleted. */
const REVOKED_KEEP_MS = 30 * DAY_MS;

export interface CleanupReport {
  rateLimits: number;
  loginRequests: number;
  loginCodes: number;
  revokedSessions: number;
  idleSessions: number;
  /** Uploads that never became part of a message and were deleted (at most 500 a run). */
  orphanUploads: number;
}

/**
 * Daily housekeeping, run by the cron trigger. One D1 batch (one subrequest) for all the SQL, then
 * one UserHub call per user that lost an idle session. Workers Free allows 50 subrequests, so a
 * run with more users than that would stop kicking; the revoke itself is already stored in D1 and
 * a socket without a valid session cannot reconnect, so the remaining sockets only linger.
 */
export async function runDailyCleanup(env: Env, now: number): Promise<CleanupReport> {
  const old = now - EXPIRED_KEEP_MS;
  const [rateLimits, loginRequests, loginCodes, revokedSessions, idle] = await env.DB.batch([
    env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(old),
    env.DB.prepare('DELETE FROM login_requests WHERE expires_at < ?').bind(old),
    env.DB.prepare('DELETE FROM login_codes WHERE used_at < ?1 OR expires_at < ?1').bind(old),
    env.DB.prepare('DELETE FROM sessions WHERE revoked_at < ?').bind(now - REVOKED_KEEP_MS),
    env.DB.prepare(
      'UPDATE sessions SET revoked_at = ?1 WHERE revoked_at IS NULL AND last_seen_at < ?2 RETURNING id, user_id',
    ).bind(now, now - SESSION_IDLE_REVOKE_MS),
  ]);

  const idleRows = (idle?.results ?? []) as { id: string; user_id: string }[];
  const byUser = new Map<string, string[]>();
  for (const { id, user_id } of idleRows) byUser.set(user_id, [...(byUser.get(user_id) ?? []), id]);
  for (const [userId, ids] of byUser) {
    try {
      await env.USER_HUB.get(env.USER_HUB.idFromName(userId)).kickSessions(ids);
    } catch (err) {
      console.error(JSON.stringify({ event: 'idle-kick-failed', userId, error: String(err) }));
    }
  }

  await cleanForwards(env, now).catch(() => console.error('forward-cleanup-failed'));
  let orphanUploads = 0;
  try {
    orphanUploads = await deleteOrphanUploads(env, now);
  } catch (err) {
    console.error(JSON.stringify({ event: 'orphan-uploads-failed', error: String(err) }));
  }

  return {
    rateLimits: rateLimits?.meta.changes ?? 0,
    loginRequests: loginRequests?.meta.changes ?? 0,
    loginCodes: loginCodes?.meta.changes ?? 0,
    revokedSessions: revokedSessions?.meta.changes ?? 0,
    idleSessions: idleRows.length,
    orphanUploads,
  };
}
