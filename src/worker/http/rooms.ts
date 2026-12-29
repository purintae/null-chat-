import { Hono, type Context } from 'hono';
import { LOOKUP_MAX, RECOVERY_BATCH } from '../../shared/limits';
import type { RoomSummary } from '../../shared/protocol';
import { searchWords } from '../../shared/search';
import { requireSession } from '../auth/session';
import type { PinResult } from '../do/pins';
import type { AppEnv, Env } from '../env';
import { healRoom, notify } from '../friends/service';
import { peersById } from '../presence';

export const roomRoutes = new Hono<AppEnv>();

roomRoutes.use('/rooms', requireSession);
roomRoutes.use('/rooms/*', requireSession);

const roomStub = (env: Env, roomId: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));

roomRoutes.get('/rooms', async (c) => {
  const me = c.get('user').id;
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.kind, m.notify FROM room_members m JOIN rooms r ON r.id = m.room_id WHERE m.user_id = ?`,
  )
    .bind(me)
    .all<{ id: string; kind: RoomSummary['kind']; notify: string }>();
  // One query for every peer I blocked; never selects blocks placed by the other side.
  const { results: blocked } = await c.env.DB.prepare(
    'SELECT blocked_id AS peer FROM user_blocks WHERE blocker_id = ?1',
  )
    .bind(me)
    .all<{ peer: string }>();
  const blockedByMe = new Set(blocked.map((b) => b.peer));

  const summaries = await Promise.all(
    results.map(async (r) => {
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
        return { r, s, other, canSend };
      } catch {
        return null; // a transient failure; the next refresh tries again
      }
    }),
  );
  const live = summaries.filter((x): x is NonNullable<typeof x> => x !== null);

  // One D1 query for every peer's names, one hub call for their online state.
  const directPeers = live.flatMap((x) => (x.r.kind === 'direct' && x.other ? [x.other.userId] : []));
  const friendPeers = live.flatMap((x) =>
    x.r.kind === 'direct' && x.other && x.canSend && x.other.canSend ? [x.other.userId] : [],
  );
  const [names, presence] = await Promise.all([
    peersById(c.env, directPeers),
    friendPeers.length > 0
      ? c.env.USER_HUB.get(c.env.USER_HUB.idFromName(me))
          .presenceOf(friendPeers)
          .catch((): Record<string, boolean> => ({}))
      : Promise.resolve<Record<string, boolean>>({}),
  ]);

  // A peer with no user row is a deleted account. Close a room its deletion left open to me.
  const leftOpen = live.filter((x) => x.r.kind === 'direct' && x.other && x.canSend && !names.has(x.other.userId));
  await Promise.allSettled(leftOpen.map((x) => roomStub(c.env, x.r.id).setCanSend(me, false)));
  for (const x of leftOpen) {
    x.canSend = false;
    x.s.members = x.s.members.map((m) => (m.userId === me ? { ...m, canSend: false } : m));
  }

  const rooms = live.map(({ r, s, other, canSend }): RoomSummary => {
    // Presence is for friends only: both members may send.
    const showOnline = !!other && canSend && other.canSend;
    const n = other ? names.get(other.userId) : undefined;
    return {
      id: r.id,
      kind: r.kind,
      peer:
        r.kind === 'direct' && other
          ? {
              userId: other.userId,
              username: n?.username ?? '',
              profileName: n?.profileName ?? '',
              avatarId: n?.avatarId ?? null,
              online: showOnline && (presence[other.userId] ?? false),
              roomId: r.id,
            }
          : null,
      lastCursor: s.lastCursor,
      lastMessage: s.lastMessage,
      unread: s.unread,
      canSend,
      notify: r.notify === 'none' ? 'none' : 'all',
      blockedByMe: r.kind === 'direct' && !!other && blockedByMe.has(other.userId),
      members: s.members,
    };
  });
  rooms.sort((x, y) => (y.lastMessage?.createdAt ?? -1) - (x.lastMessage?.createdAt ?? -1));
  // Membership comes from D1 even if an individual ChatRoom was unreachable.
  if (c.req.query('membership') === '1') return c.json({ rooms, memberRoomIds: results.map(r => r.id) });
  // Earlier clients prune everything absent from a successful response.
  if (rooms.length !== results.length) return c.json({ error: 'incomplete_rooms' }, 503);
  return c.json(rooms);
});

// Reconcile messages after a reload without replaying a send or guessing from a history page.
roomRoutes.post('/rooms/:id/sent-texts', async (c) => {
  const body = await c.req.json<{ ids?: unknown }>().catch(() => null);
  const ids = body?.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > RECOVERY_BATCH ||
      !ids.every(id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
    return c.json({ error: 'invalid_body' }, 400);
  }
  const me = c.get('user').id;
  const roomId = c.req.param('id');
  const member = await c.env.DB.prepare('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(roomId, me).first();
  if (!member) return c.json({ error: 'not_found' }, 404);
  return c.json(await roomStub(c.env, roomId).sentTexts(me, ids));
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
  const from = intParam(c.req.query('from'));
  const aroundId = c.req.query('aroundId');
  const limit = intParam(c.req.query('limit'));
  if (before === null || around === null || from === null || limit === null) return c.json({ error: 'invalid_query' }, 400);
  // `from` and `aroundId` each stand alone. `before` with `around` was accepted before them and still is.
  const onwardOrById = from !== undefined || aroundId !== undefined;
  if (onwardOrById && [before, around, from, aroundId].filter((v) => v !== undefined).length > 1) {
    return c.json({ error: 'invalid_query' }, 400);
  }
  if (aroundId !== undefined && (aroundId === '' || aroundId.length > 64)) return c.json({ error: 'invalid_query' }, 400);

  const member = await c.env.DB.prepare('SELECT 1 AS ok FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(roomId, me)
    .first();
  if (!member) return c.json({ error: 'not_found' }, 404);

  const q: { before?: number; around?: number; from?: number; aroundId?: string; limit?: number } = {};
  if (before !== undefined) q.before = before;
  if (around !== undefined) q.around = around;
  if (from !== undefined) q.from = from;
  if (aroundId !== undefined) q.aroundId = aroundId;
  if (limit !== undefined) q.limit = limit;
  if (onwardOrById) c.header('Cache-Control', 'no-store');
  try {
    const page = await roomStub(c.env, roomId).history(me, q);
    return page ? c.json(page) : c.json({ error: 'not_found' }, 404);
  } catch {
    // For `from` and `aroundId` the app must not take a room that could not answer for a message that is gone.
    return onwardOrById ? c.json({ error: 'unavailable' }, 503) : c.json({ error: 'not_found' }, 404);
  }
});

// A POST although it only reads: the ids do not fit well in a URL.
roomRoutes.post('/rooms/:id/messages/lookup', async (c) => {
  const me = c.get('user').id;
  const roomId = c.req.param('id');
  const body = await c.req.json<{ ids?: unknown } | null>().catch(() => null);
  const ids = body?.ids;
  if (
    !Array.isArray(ids) || ids.length < 1 || ids.length > LOOKUP_MAX ||
    !ids.every((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64)
  ) {
    return c.json({ error: 'invalid' }, 400);
  }
  if (!(await memberOf(c.env, roomId, me))) return c.json({ error: 'not_found' }, 404);
  c.header('Cache-Control', 'no-store');
  try {
    return c.json(await roomStub(c.env, roomId).lookup(me, ids));
  } catch {
    return c.json({ error: 'unavailable' }, 503);
  }
});

// A POST although it only reads: a query is often chat content, and a URL stays in logs. Never log it.
roomRoutes.post('/rooms/:id/search', async (c) => {
  const me = c.get('user').id;
  const roomId = c.req.param('id');
  const body = await c.req.json<{ q?: unknown; before?: unknown } | null>().catch(() => null);
  const words = typeof body?.q === 'string' ? searchWords(body.q) : null;
  const before = body?.before;
  if (!words || (before !== undefined && (typeof before !== 'number' || !Number.isSafeInteger(before) || before < 0))) {
    return c.json({ error: 'invalid' }, 400);
  }
  // One read is both the permission check and who is still there.
  const { results } = await c.env.DB.prepare('SELECT user_id FROM room_members WHERE room_id = ?')
    .bind(roomId)
    .all<{ user_id: string }>();
  const present = results.map((r) => r.user_id);
  if (!present.includes(me)) return c.json({ error: 'not_found' }, 404);
  c.header('Cache-Control', 'no-store');
  try {
    return c.json(await roomStub(c.env, roomId).search(me, words, { before, present }));
  } catch {
    // Not 404: the app must not take a room that could not answer for one with no such messages.
    return c.json({ error: 'unavailable' }, 503);
  }
});

// Both reads (including uncertain timeout recovery) and writes are membership checked in the room.
roomRoutes.on(['GET', 'POST'], '/rooms/:id/messages/:messageId/reactions', async c => {
  const userId = c.get('user').id;
  const { id, messageId } = c.req.param();
  if (!id || !messageId || id.length > 64 || messageId.length > 64) return c.json({ error: 'invalid' }, 400);
  let input: { emoji: string; active: boolean } | undefined;
  if (c.req.method === 'POST') {
    const body = await c.req.json<{emoji?: unknown; active?: unknown}>().catch(() => null);
    if (typeof body?.emoji !== 'string' || typeof body.active !== 'boolean') return c.json({ error: 'invalid' }, 400);
    input = { emoji: body.emoji, active: body.active };
  }
  const member = await c.env.DB.prepare('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(id, userId).first();
  if (!member) return c.json({ error: 'not_found' }, 404);
  const result = await roomStub(c.env, id).reaction(userId, messageId, input);
  if (!result.ok) return c.json({ error: result.reason }, result.reason === 'invalid' ? 400 : result.reason === 'not_allowed' ? 403 : 404);
  c.header('Cache-Control', 'no-store');
  return c.json(result.state);
});

// A room's pins, shared by its members. The room object decides who may change them; a closed room can be read.
const memberOf = (env: Env, roomId: string, userId: string) =>
  env.DB.prepare('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?').bind(roomId, userId).first();

const pinAnswer = (c: Context<AppEnv>, r: PinResult) => {
  c.header('Cache-Control', 'no-store');
  if (r.ok) return c.json(r.state);
  if (r.reason === 'full') return c.json({ error: 'full', pins: r.state }, 409);
  return c.json({ error: r.reason }, r.reason === 'not_allowed' ? 403 : 404);
};

roomRoutes.get('/rooms/:id/pins', async (c) => {
  const me = c.get('user').id;
  const roomId = c.req.param('id');
  if (!(await memberOf(c.env, roomId, me))) return c.json({ error: 'not_found' }, 404);
  return pinAnswer(c, await roomStub(c.env, roomId).pins(me));
});

roomRoutes.on(['PUT', 'DELETE'], '/rooms/:id/pins/:messageId', async (c) => {
  const me = c.get('user').id;
  const { id: roomId, messageId } = c.req.param();
  if (!roomId || !messageId || roomId.length > 64 || messageId.length > 64) return c.json({ error: 'invalid' }, 400);
  let replace: string | undefined;
  if (c.req.method === 'PUT') {
    const body = await c.req.json<{ replace?: unknown } | null>().catch(() => null);
    if (body === null || typeof body !== 'object') return c.json({ error: 'invalid' }, 400);
    if (body.replace !== undefined && (typeof body.replace !== 'string' || body.replace.length > 64)) return c.json({ error: 'invalid' }, 400);
    replace = body.replace;
  }
  if (!(await memberOf(c.env, roomId, me))) return c.json({ error: 'not_found' }, 404);
  const room = roomStub(c.env, roomId);
  return pinAnswer(c, c.req.method === 'PUT' ? await room.pin(me, messageId, replace) : await room.unpin(me, messageId));
});
