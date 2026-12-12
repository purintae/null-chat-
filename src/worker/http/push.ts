import { Hono } from 'hono';
import { PUSH_TEST_PER_USER } from '../../shared/limits';
import { hit } from '../auth/ratelimit';
import { requireSession } from '../auth/session';
import type { AppEnv } from '../env';
import { isPushEndpointAllowed } from '../push/rules';
import { fromBase64Url } from '../push/webpush';

export const pushRoutes = new Hono<AppEnv>();

pushRoutes.use('/push/*', requireSession);

const hubOf = (c: { env: AppEnv['Bindings'] }, userId: string) =>
  c.env.USER_HUB.get(c.env.USER_HUB.idFromName(userId));

/** A base64url string that decodes to exactly `len` bytes (and, for the public key, starts with 0x04). */
function bytesOf(v: unknown, len: number, firstByte?: number): boolean {
  if (typeof v !== 'string' || v.length > 200) return false;
  try {
    const b = fromBase64Url(v);
    return b.length === len && (firstByte === undefined || b[0] === firstByte);
  } catch {
    return false;
  }
}

pushRoutes.get('/push/config', (c) => c.json({ publicKey: c.env.VAPID_PUBLIC_KEY }));

pushRoutes.put('/push/subscription', async (c) => {
  let body: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } | null } | null;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_body' }, 400);
  }
  const endpoint = body?.endpoint;
  const keys = body?.keys;
  if (typeof endpoint !== 'string' || !keys || typeof keys !== 'object') return c.json({ error: 'invalid_body' }, 400);
  if (!isPushEndpointAllowed(endpoint)) return c.json({ error: 'invalid_endpoint' }, 400);
  if (!bytesOf(keys.p256dh, 65, 0x04) || !bytesOf(keys.auth, 16)) return c.json({ error: 'invalid_keys' }, 400);
  const user = c.get('user');
  const ok = await hubOf(c, user.id).pushSubscribe(
    c.get('sessionId'),
    { endpoint, p256dh: keys.p256dh as string, auth: keys.auth as string },
    user.id,
  );
  // The hub already revoked this session: the request raced a sign-out.
  if (!ok) return c.json({ error: 'unauthorized' }, 401);
  return c.body(null, 204);
});

pushRoutes.delete('/push/subscription', async (c) => {
  let endpoint: unknown;
  try {
    endpoint = ((await c.req.json()) as { endpoint?: unknown } | null)?.endpoint;
  } catch {
    return c.json({ error: 'invalid_body' }, 400);
  }
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return c.json({ error: 'invalid_body' }, 400);
  await hubOf(c, c.get('user').id).pushUnsubscribe(endpoint);
  return c.body(null, 204);
});

/** Sends the test push to this device's own subscription (the one that taps the button is on screen). */
pushRoutes.post('/push/test', async (c) => {
  const user = c.get('user');
  if (!(await hit(c.env, `push-test:${user.id}`, PUSH_TEST_PER_USER.limit, PUSH_TEST_PER_USER.windowSec))) {
    return c.json({ error: 'rate_limited' }, 429);
  }
  await hubOf(c, user.id).pushTest(c.get('sessionId'));
  return c.body(null, 202);
});
