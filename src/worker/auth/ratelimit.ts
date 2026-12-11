import type { Env } from '../env';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Share of hit() calls that also prune old rows. */
export const PRUNE_PROBABILITY = 0.01;

/**
 * Fixed-window counter in D1. Returns false once `limit` hits have been
 * exceeded inside the current window. One atomic upsert, so concurrent
 * requests cannot lose counts. About 1 call in 100 also prunes old rows.
 */
export async function hit(
  env: Env,
  key: string,
  limit: number,
  windowSec: number,
): Promise<boolean> {
  const now = Date.now();
  const cutoff = now - windowSec * 1000;
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
     ON CONFLICT(key) DO UPDATE SET
       window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END,
       count = CASE WHEN window_start <= ?3 THEN 1 ELSE count + 1 END
     RETURNING count`,
  )
    .bind(key, now, cutoff)
    .first<{ count: number }>();
  if (Math.random() < PRUNE_PROBABILITY) {
    try {
      await pruneExpired(env, now);
    } catch {
      // Housekeeping only; the next lucky call tries again.
    }
  }
  return (row?.count ?? 1) <= limit;
}

/**
 * Housekeeping: deletes rate-limit windows (every window is at most an hour)
 * and login requests/codes that expired more than a day ago.
 */
export async function pruneExpired(env: Env, now = Date.now()): Promise<void> {
  const cutoff = now - DAY_MS;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(cutoff),
    env.DB.prepare('DELETE FROM login_requests WHERE expires_at < ?').bind(cutoff),
    env.DB.prepare('DELETE FROM login_codes WHERE expires_at < ?').bind(cutoff),
  ]);
}
