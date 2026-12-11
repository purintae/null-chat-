import { Hono } from 'hono';
import { kickSessions, requireSession } from '../auth/session';
import type { AppEnv } from '../env';

export const sessionRoutes = new Hono<AppEnv>();

interface SessionListRow {
  id: string;
  device_label: string;
  last_seen_at: number;
}

sessionRoutes.get('/sessions', requireSession, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, device_label, last_seen_at FROM sessions
      WHERE user_id = ? AND revoked_at IS NULL ORDER BY last_seen_at DESC`,
  )
    .bind(c.get('user').id)
    .all<SessionListRow>();
  const current = c.get('sessionId');
  return c.json(
    results.map((r) => ({
      id: r.id,
      deviceLabel: r.device_label,
      lastSeenAt: r.last_seen_at,
      current: r.id === current,
    })),
  );
});

/** Idempotent: revoking an already revoked session of mine kicks its sockets again. */
sessionRoutes.delete('/sessions/:id', requireSession, async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  await c.env.DB.prepare(
    'UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
  )
    .bind(Date.now(), id, user.id)
    .run();
  const revoked = await c.env.DB.prepare(
    'SELECT 1 AS x FROM sessions WHERE id = ? AND user_id = ? AND revoked_at IS NOT NULL',
  )
    .bind(id, user.id)
    .first();
  if (!revoked) return c.json({ error: 'not_found' }, 404);
  await kickSessions(c.env, user.id, [id]);
  return c.body(null, 204);
});
