import type { Env } from '../env';

/**
 * Fixed-window counter in D1. Returns false once `limit` hits have been
 * exceeded inside the current window. One atomic upsert, so concurrent
 * requests cannot lose counts.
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
  return (row?.count ?? 1) <= limit;
}
