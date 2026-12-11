import { Hono } from 'hono';
import type { RoomSummary } from '../../shared/protocol';
import type { Peer } from '../../shared/types';
import { requireSession } from '../auth/session';
import type { AppEnv, Env } from '../env';
import { healRoom, notify } from '../friends/service';

export const roomRoutes = new Hono<AppEnv>();

roomRoutes.use('/rooms', requireSession);
roomRoutes.use('/rooms/*', requireSession);

const roomStub = (env: Env, roomId: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));

/** `showOnline` is false unless both members may send (friends): presence is for friends only. */
async function buildPeer(env: Env, peerId: string, roomId: string, showOnline: boolean): Promise<Peer> {
  const u = await env.DB.prepare('SELECT username, profile_name FROM users WHERE id = ?')
    .bind(peerId)
    .first<{ username: string; profile_name: string }>();
  let online = false;
  if (u && showOnline) {
    try {
      online = await env.USER_HUB.get(env.USER_HUB.idFromName(peerId)).isOnline();
    } catch {
      online = false;
    }
  }
  return { userId: peerId, username: u?.username ?? '', profileName: u?.profile_name ?? '', online, roomId };
}

roomRoutes.get('/rooms', async (c) => {
  const me = c.get('user').id;
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.kind, m.notify FROM room_members m JOIN rooms r ON r.id = m.room_id WHERE m.user_id = ?`,
  )
    .bind(me)
    .all<{ id: string; kind: RoomSummary['kind']; notify: string }>();
  // One query for every peer I blocked; never selects blocks placed by the other side.
  const { results: blocked } = await c.env.DB.prepare(
    `SELECT CASE WHEN user_a = ?1 THEN user_b ELSE user_a END AS peer
     FROM relationships WHERE status = 'blocked' AND blocked_by = ?1 AND (user_a = ?1 OR user_b = ?1)`,
  )
    .bind(me)
    .all<{ peer: string }>();
  const blockedByMe = new Set(blocked.map((b) => b.peer));

  const settled = await Promise.all(
    results.map(async (r): Promise<RoomSummary | null> => {
      try {
        const stub = roomStub(c.env, r.id);
        let s = await stub.summary(me);
        if (!s) {
          // D1 lists me but the room object does not: repair it from D1 once.
          await healRoom(c.env, r.id);
          s = await stub.summary(me);
        }
        if (!s) return null;
        const other = s.members.find((m) => m.userId !== me);
        const canSend = s.members.find((m) => m.userId === me)?.canSend ?? false;
        return {
          id: r.id,
          kind: r.kind,
          peer:
            r.kind === 'direct' && other
              ? await buildPeer(c.env, other.userId, r.id, canSend && other.canSend)
              : null,
          lastCursor: s.lastCursor,
          lastMessage: s.lastMessage,
          unread: s.unread,
          canSend,
          notify: r.notify === 'none' ? 'none' : 'all',
          blockedByMe: r.kind === 'direct' && !!other && blockedByMe.has(other.userId),
          members: s.members,
        };
      } catch {
        return null; // a transient failure; the next refresh tries again
      }
    }),
  );
  const rooms = settled.filter((r): r is RoomSummary => r !== null);
  rooms.sort((x, y) => (y.lastMessage?.createdAt ?? -1) - (x.lastMessage?.createdAt ?? -1));
  return c.json(rooms);
});

roomRoutes.patch('/rooms/:id/notify', async (c) => {
  const me = c.get('user').id;
  const roomId = c.req.param('id');
  let value: unknown;
  try {
    value = ((await c.req.json()) as { notify?: unknown } | null)?.notify;
  } catch {
    return c.json({ error: 'invalid_body' }, 400);
  }
  if (value !== 'all' && value !== 'none') return c.json({ error: 'invalid_body' }, 400);
  const res = await c.env.DB.prepare('UPDATE room_members SET notify = ? WHERE room_id = ? AND user_id = ?')
    .bind(value, roomId, me)
    .run();
  if (res.meta.changes === 0) return c.json({ error: 'not_found' }, 404);
  await notify(c.env, [me], { t: 'rooms.changed' });
  return c.body(null, 204);
});

/** A non-negative integer query value, `undefined` when absent, `null` when malformed. */
function intParam(raw: string | undefined): number | undefined | null {
  if (raw === undefined) return undefined;
  if (!/^\d{1,15}$/.test(raw)) return null;
  return Number(raw);
}

roomRoutes.get('/rooms/:id/messages', async (c) => {
  const me = c.get('user').id;
  const roomId = c.req.param('id');
  const before = intParam(c.req.query('before'));
  const around = intParam(c.req.query('around'));
  const limit = intParam(c.req.query('limit'));
  if (before === null || around === null || limit === null) return c.json({ error: 'invalid_query' }, 400);

  const member = await c.env.DB.prepare('SELECT 1 AS ok FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(roomId, me)
    .first();
  if (!member) return c.json({ error: 'not_found' }, 404);

  const q: { before?: number; around?: number; limit?: number } = {};
  if (before !== undefined) q.before = before;
  if (around !== undefined) q.around = around;
  if (limit !== undefined) q.limit = limit;
  try {
    return c.json(await roomStub(c.env, roomId).history(me, q));
  } catch {
    return c.json({ error: 'not_found' }, 404);
  }
});
