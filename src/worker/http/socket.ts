import { Hono } from 'hono';
import { deviceLabel, requireSession } from '../auth/session';
import type { AppEnv } from '../env';

export const socketRoutes = new Hono<AppEnv>();

socketRoutes.get('/socket', requireSession, async (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
    return c.json({ error: 'upgrade_required' }, 426);
  }
  const user = c.get('user');
  // The UserHub trusts only these headers, so they are always overwritten here.
  const headers = new Headers(c.req.raw.headers);
  headers.set('X-User-Id', user.id);
  headers.set('X-Session-Id', c.get('sessionId'));
  headers.set('X-Device-Label', deviceLabel(c.req.raw));
  const hub = c.env.USER_HUB.get(c.env.USER_HUB.idFromName(user.id));
  return await hub.fetch(new Request(c.req.raw, { headers }));
});
