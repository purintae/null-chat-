import { Hono } from 'hono';
import { requireSession } from '../auth/session';
import type { AppEnv } from '../env';
import { serveAttachment } from '../files/serve';
import { createAttachment, parseCreate, receiveBlob, receiveThumb, type UploadResult } from '../files/service';

export const fileRoutes = new Hono<AppEnv>();

const uploadReply = (c: { body: (b: null, s: 204) => Response; json: (o: object, s: 404 | 409 | 413 | 415 | 507) => Response }, r: UploadResult) =>
  r.ok ? c.body(null, 204) : c.json({ error: r.error }, r.status);

/** Reserve the space and get an id; the bytes follow in `PUT …/blob` (and `…/thumb`). */
fileRoutes.post('/rooms/:id/attachments', requireSession, async (c) => {
  const me = c.get('user').id;
  const roomId = c.req.param('id');
  const member = await c.env.DB.prepare('SELECT 1 AS x FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(roomId, me)
    .first();
  if (!member) return c.json({ error: 'not_found' }, 404);

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_body' }, 400);
  }
  const input = parseCreate(body);
  if (input === 'too_large') return c.json({ error: 'too_large' }, 413);
  if (!input) return c.json({ error: 'invalid_body' }, 400);

  // A closed room (unfriended, blocked, deleted account) takes no new files.
  const canSend = await c.env.CHAT_ROOM.get(c.env.CHAT_ROOM.idFromName(roomId)).canSend(me);
  if (!canSend) return c.json({ error: 'not_allowed' }, 403);

  const id = await createAttachment(c.env, me, roomId, input);
  if (!id) return c.json({ error: 'storage_full' }, 507);
  return c.json({ id }, 201);
});

fileRoutes.put('/attachments/:id/blob', requireSession, async (c) =>
  uploadReply(c, await receiveBlob(c.env, c.get('user').id, c.req.param('id'), c.req.raw)),
);

fileRoutes.put('/attachments/:id/thumb', requireSession, async (c) =>
  uploadReply(c, await receiveThumb(c.env, c.get('user').id, c.req.param('id'), c.req.raw)),
);

fileRoutes.get('/files/:id', requireSession, (c) => serveAttachment(c, false));
fileRoutes.get('/files/:id/thumb', requireSession, (c) => serveAttachment(c, true));
