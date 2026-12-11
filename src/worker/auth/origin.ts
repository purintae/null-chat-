import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env';

/**
 * CSRF guard: any request that is not GET/HEAD, and any WebSocket upgrade,
 * must carry an Origin header equal to the request's own origin.
 */
export const checkOrigin = createMiddleware<AppEnv>(async (c, next) => {
  const method = c.req.method;
  const isUpgrade = c.req.header('Upgrade')?.toLowerCase() === 'websocket';
  const safe = method === 'GET' || method === 'HEAD';
  if (!safe || isUpgrade) {
    const origin = c.req.header('Origin');
    if (!origin || origin !== new URL(c.req.url).origin) {
      return c.json({ error: 'forbidden_origin' }, 403);
    }
  }
  await next();
});
