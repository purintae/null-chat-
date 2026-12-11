import { Hono } from 'hono';
import { FRIEND_REQUEST_PER_USER, USERNAME_INPUT_MAX } from '../../shared/limits';
import { isUsernameFormat, usernameFromInput } from '../../shared/names';
import { hit } from '../auth/ratelimit';
import { requireSession } from '../auth/session';
import type { AppEnv } from '../env';
import {
  acceptRequest,
  blockUser,
  declineRequest,
  listFriends,
  sendRequest,
  unblockUser,
  unfriend,
} from '../friends/service';

export const friendRoutes = new Hono<AppEnv>();

friendRoutes.use('/friends', requireSession);
friendRoutes.use('/friends/*', requireSession);

friendRoutes.get('/friends', async (c) => c.json(await listFriends(c.env, c.get('user').id)));

friendRoutes.post('/friends/requests', async (c) => {
  const me = c.get('user').id;
  let username = '';
  try {
    const b = (await c.req.json()) as { username?: unknown };
    if (typeof b.username !== 'string') return c.json({ error: 'invalid_body' }, 400);
    // Accepts a username, @username, or the pasted "ลิงก์ของฉัน" URL.
    username = usernameFromInput(b.username);
  } catch {
    return c.json({ error: 'invalid_body' }, 400);
  }
  // Shape only — says nothing about whether the account exists.
  if (username.length > USERNAME_INPUT_MAX || !isUsernameFormat(username)) return c.json({ error: 'invalid' }, 400);
  // Before the lookup, so the limit also caps username probing.
  if (!(await hit(c.env, `friend_req:${me}`, FRIEND_REQUEST_PER_USER.limit, FRIEND_REQUEST_PER_USER.windowSec))) {
    return c.json({ error: 'rate_limited' }, 429);
  }
  await sendRequest(c.env, me, username);
  return c.json({}, 202);
});

const ok = (c: { json: (v: unknown, s?: 404) => Response }, done: boolean): Response =>
  done ? c.json({}) : c.json({ error: 'not_found' }, 404);

friendRoutes.post('/friends/:userId/accept', async (c) =>
  ok(c, await acceptRequest(c.env, c.get('user').id, c.req.param('userId'))),
);
friendRoutes.post('/friends/:userId/decline', async (c) =>
  ok(c, await declineRequest(c.env, c.get('user').id, c.req.param('userId'))),
);
friendRoutes.post('/friends/:userId/block', async (c) =>
  ok(c, await blockUser(c.env, c.get('user').id, c.req.param('userId'))),
);
friendRoutes.delete('/friends/:userId/block', async (c) =>
  ok(c, await unblockUser(c.env, c.get('user').id, c.req.param('userId'))),
);
friendRoutes.delete('/friends/:userId', async (c) =>
  ok(c, await unfriend(c.env, c.get('user').id, c.req.param('userId'))),
);
