import type { ActivityAddInput, ActivityKind, ActivityResolution } from '../../shared/activity';
import type { ServerMsg } from '../../shared/protocol';
import type { Peer } from '../../shared/types';
import type { Env } from '../env';

export type { Peer };

export interface FriendLists {
  friends: Peer[];
  incoming: Peer[];
  outgoing: Peer[];
  blocked: Peer[];
}

interface Rel {
  status: 'pending' | 'friends' | 'blocked';
  requested_by: string | null;
  blocked_by: string | null;
  declined_at: number | null;
}

/** Relationship rows always store the smaller id first. */
export const orderedPair = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);
const directKey = (x: string, y: string): string => orderedPair(x, y).join(':');

const roomStub = (env: Env, roomId: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
const hubStub = (env: Env, userId: string) => env.USER_HUB.get(env.USER_HUB.idFromName(userId));

/** Best-effort fan-out: D1 has already committed, so a hub failure must not fail the request. */
export async function notify(env: Env, userIds: string[], msg: ServerMsg): Promise<void> {
  await Promise.allSettled(userIds.map((id) => hubStub(env, id).deliver(msg)));
}

/** `notify` to every user I have a relationships row with (any status). Best effort: never throws. */
export async function notifyRelated(env: Env, userId: string, msg: ServerMsg): Promise<void> {
  try {
    const { results } = await env.DB.prepare(
      `SELECT CASE WHEN user_a = ?1 THEN user_b ELSE user_a END AS id FROM relationships WHERE user_a = ?1 OR user_b = ?1`,
    )
      .bind(userId)
      .all<{ id: string }>();
    await notify(env, results.map((r) => r.id), msg);
  } catch (err) {
    console.error(JSON.stringify({ event: 'notify-related-failed', error: String(err).slice(0, 200) }));
  }
}

/**
 * Each side forgets the other's cached presence: while they are not friends no `online`
 * delivery reaches it, so a kept entry would be stale when they become friends again.
 * Best effort, like `notify`.
 */
async function forgetPresence(env: Env, a: string, b: string): Promise<void> {
  await Promise.allSettled([hubStub(env, a).forgetPresence(b), hubStub(env, b).forgetPresence(a)]);
}

/** Adds an activity row at a user's hub. Never throws: the action it logs already succeeded. */
export async function logActivity(env: Env, userId: string, input: ActivityAddInput): Promise<void> {
  try {
    await hubStub(env, userId).activityAdd(input);
  } catch {
    // best effort
  }
}

export async function resolveActivity(
  env: Env,
  userId: string,
  kind: ActivityKind,
  refId: string,
  resolution: ActivityResolution,
): Promise<void> {
  try {
    await hubStub(env, userId).activityResolve(kind, refId, resolution);
  } catch {
    // best effort
  }
}

/** `accepter` took `requester`'s pending request: close their row, tell the requester. */
async function logAccepted(env: Env, accepter: string, requester: string): Promise<void> {
  await Promise.all([
    resolveActivity(env, accepter, 'friend.request', requester, 'accepted'),
    logActivity(env, requester, { kind: 'friend.accepted', actorUserId: accepter, refId: accepter }),
  ]);
}

async function getRel(env: Env, me: string, other: string): Promise<Rel | null> {
  const [a, b] = orderedPair(me, other);
  return env.DB.prepare(
    'SELECT status, requested_by, blocked_by, declined_at FROM relationships WHERE user_a = ? AND user_b = ?',
  )
    .bind(a, b)
    .first<Rel>();
}

async function findRoomId(env: Env, x: string, y: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT id FROM rooms WHERE direct_key = ?')
    .bind(directKey(x, y))
    .first<{ id: string }>();
  return row?.id ?? null;
}

async function setRoomCanSend(env: Env, roomId: string, users: string[], canSend: boolean): Promise<void> {
  const room = roomStub(env, roomId);
  for (const u of users) await room.setCanSend(u, canSend);
}

/**
 * Re-creates a ChatRoom's members from D1 room_members when the room object
 * lost them (or an init never ran). Idempotent: existing members are kept as
 * they are. Members added here of a direct room may send only while the pair
 * are friends.
 */
export async function healRoom(env: Env, roomId: string): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT m.user_id, m.role, r.kind FROM room_members m JOIN rooms r ON r.id = m.room_id
      WHERE m.room_id = ? ORDER BY m.user_id`,
  )
    .bind(roomId)
    .all<{ user_id: string; role: 'owner' | 'member'; kind: string }>();
  if (results.length === 0) return;
  let canSend = true;
  if (results[0]!.kind === 'direct') {
    const [x, y] = results;
    canSend = x !== undefined && y !== undefined && (await getRel(env, x.user_id, y.user_id))?.status === 'friends';
  }
  await roomStub(env, roomId).init(
    roomId,
    results.map((r) => ({ userId: r.user_id, role: r.role, canSend })),
  );
}

/**
 * Turns a pending/friends row into friends and makes sure the direct room
 * exists and is open. Returns false, opening nothing, when the row is gone or
 * became a block meanwhile.
 */
export async function makeFriends(env: Env, me: string, other: string): Promise<boolean> {
  const [a, b] = orderedPair(me, other);
  const now = Date.now();
  const res = await env.DB.prepare(
    `UPDATE relationships SET status = 'friends', declined_at = NULL, updated_at = ?
      WHERE user_a = ? AND user_b = ? AND status IN ('pending', 'friends')`,
  )
    .bind(now, a, b)
    .run();
  if (res.meta.changes === 0) return false;

  let roomId = await findRoomId(env, a, b);
  const created = roomId === null;
  if (created) {
    const id = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO rooms (id, kind, direct_key, created_at) VALUES (?, 'direct', ?, ?)",
      ).bind(id, directKey(a, b), now),
      env.DB.prepare(
        `INSERT OR IGNORE INTO room_members (room_id, user_id, role, joined_at)
         SELECT id, ?2, 'member', ?4 FROM rooms WHERE direct_key = ?1
         UNION ALL SELECT id, ?3, 'member', ?4 FROM rooms WHERE direct_key = ?1`,
      ).bind(directKey(a, b), a, b, now),
    ]);
    roomId = await findRoomId(env, a, b);
  }
  if (roomId) {
    // Members come from D1 (idempotent); re-open existing members for the re-friend case.
    await healRoom(env, roomId);
    if (!created) await setRoomCanSend(env, roomId, [a, b], true);
  }
  await forgetPresence(env, a, b);
  await notify(env, [a, b], { t: 'friends.changed' });
  if (created) await notify(env, [a, b], { t: 'rooms.changed' });
  return true;
}

async function activeUserId(env: Env, username: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT id FROM users WHERE username = ? AND disabled_at IS NULL')
    .bind(username)
    .first<{ id: string }>();
  return row?.id ?? null;
}

/** Sends a request. Every outcome looks the same to the caller; only real changes notify. */
export async function sendRequest(env: Env, me: string, username: string): Promise<void> {
  const target = await activeUserId(env, username);
  if (!target || target === me) return;
  const rel = await getRel(env, me, target);
  if (!rel) {
    const [a, b] = orderedPair(me, target);
    const now = Date.now();
    const res = await env.DB.prepare(
      `INSERT OR IGNORE INTO relationships (user_a, user_b, status, requested_by, created_at, updated_at)
       VALUES (?, ?, 'pending', ?, ?, ?)`,
    )
      .bind(a, b, me, now, now)
      .run();
    if (res.meta.changes > 0) {
      await notify(env, [me, target], { t: 'friends.changed' });
      await logActivity(env, target, { kind: 'friend.request', actorUserId: me, refId: me });
    }
    return;
  }
  // Both asked each other: that is an accept of the other side's request.
  if (rel.status === 'pending' && rel.requested_by === target && (await makeFriends(env, me, target))) {
    await logAccepted(env, me, target);
  }
}

export async function acceptRequest(env: Env, me: string, other: string): Promise<boolean> {
  const rel = await getRel(env, me, other);
  if (!rel) return false;
  const ok =
    (rel.status === 'pending' && rel.requested_by === other) || rel.status === 'friends';
  if (!ok) return false;
  const wasPending = rel.status === 'pending';
  const done = await makeFriends(env, me, other);
  if (done && wasPending) await logAccepted(env, me, other);
  return done;
}

export async function declineRequest(env: Env, me: string, other: string): Promise<boolean> {
  const [a, b] = orderedPair(me, other);
  const res = await env.DB.prepare(
    `UPDATE relationships SET declined_at = COALESCE(declined_at, ?), updated_at = ?
      WHERE user_a = ? AND user_b = ? AND status = 'pending' AND requested_by = ?`,
  )
    .bind(Date.now(), Date.now(), a, b, other)
    .run();
  if (res.meta.changes === 0) return false;
  // Spec 7.1: the requester is not told; only the decliner's lists change.
  await notify(env, [me], { t: 'friends.changed' });
  await resolveActivity(env, me, 'friend.request', other, 'declined');
  return true;
}

/** Records my own block of `other`; a repeat keeps the first date. */
async function addUserBlock(env: Env, me: string, other: string, now: number): Promise<void> {
  await env.DB.prepare('INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)')
    .bind(me, other, now)
    .run();
}

export async function blockUser(env: Env, me: string, other: string): Promise<boolean> {
  if (me === other) return false;
  const exists = await env.DB.prepare('SELECT 1 AS x FROM users WHERE id = ?').bind(other).first();
  if (!exists) return false;
  const [a, b] = orderedPair(me, other);
  const rel = await getRel(env, me, other);
  const now = Date.now();
  // Already blocked by the other side: never take over their block, and say nothing. My own block
  // is still stored, so it outlives theirs; the relationship (and the closed room) stays as it is.
  if (rel?.status === 'blocked' && rel.blocked_by !== me) {
    await addUserBlock(env, me, other, now);
    await notify(env, [me], { t: 'friends.changed' });
    await resolveActivity(env, me, 'friend.request', other, 'blocked');
    return true;
  }
  // Close the room first: if this throws, D1 is untouched and a retry works.
  const roomId = await findRoomId(env, a, b);
  if (roomId) await setRoomCanSend(env, roomId, [a, b], false);
  await env.DB.prepare(
    `INSERT INTO relationships (user_a, user_b, status, requested_by, blocked_by, created_at, updated_at)
     VALUES (?1, ?2, 'blocked', NULL, ?3, ?4, ?4)
     ON CONFLICT(user_a, user_b) DO UPDATE SET
       status = 'blocked', blocked_by = ?3, requested_by = NULL, declined_at = NULL, updated_at = ?4
       WHERE relationships.status != 'blocked' OR relationships.blocked_by = ?3`,
  )
    .bind(a, b, me, now)
    .run();
  await addUserBlock(env, me, other, now);
  await forgetPresence(env, a, b);
  // The blocked user is not told; they see the room closed on their next refresh.
  await notify(env, [me], { t: 'friends.changed' });
  await resolveActivity(env, me, 'friend.request', other, 'blocked');
  return true;
}

/**
 * Lifts my own block. If the other side blocked me too, the relationship stays blocked, now
 * attributed to them, so the room stays closed; otherwise it is removed. One batch, so it is
 * all or nothing.
 */
export async function unblockUser(env: Env, me: string, other: string): Promise<boolean> {
  const [a, b] = orderedPair(me, other);
  const [mine] = await env.DB.batch([
    env.DB.prepare('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?').bind(me, other),
    env.DB.prepare(
      `UPDATE relationships SET blocked_by = ?3, updated_at = ?4
        WHERE user_a = ?1 AND user_b = ?2 AND status = 'blocked' AND blocked_by = ?5
          AND EXISTS (SELECT 1 FROM user_blocks WHERE blocker_id = ?3 AND blocked_id = ?5)`,
    ).bind(a, b, other, Date.now(), me),
    env.DB.prepare(
      "DELETE FROM relationships WHERE user_a = ? AND user_b = ? AND status = 'blocked' AND blocked_by = ?",
    ).bind(a, b, me),
  ]);
  if (mine!.meta.changes === 0) return false;
  await notify(env, [a, b], { t: 'friends.changed' });
  return true;
}

export async function unfriend(env: Env, me: string, other: string): Promise<boolean> {
  const [a, b] = orderedPair(me, other);
  const rel = await getRel(env, me, other);
  if (rel?.status !== 'friends') return false;
  // Close the room first: if this throws, the friendship stays and a retry works.
  const roomId = await findRoomId(env, a, b);
  if (roomId) await setRoomCanSend(env, roomId, [a, b], false);
  const res = await env.DB.prepare(
    "DELETE FROM relationships WHERE user_a = ? AND user_b = ? AND status = 'friends'",
  )
    .bind(a, b)
    .run();
  if (res.meta.changes === 0) return false;
  await forgetPresence(env, a, b);
  await notify(env, [a, b], { t: 'friends.changed' });
  return true;
}

interface ListRow {
  user_id: string;
  username: string;
  profile_name: string;
  avatar_id: string | null;
  status: Rel['status'];
  requested_by: string | null;
  blocked_by: string | null;
  declined_at: number | null;
  room_id: string | null;
}

export async function listFriends(env: Env, me: string): Promise<FriendLists> {
  const { results } = await env.DB.prepare(
    `SELECT u.id AS user_id, u.username, u.profile_name, u.avatar_id, r.status, r.requested_by, r.blocked_by,
            r.declined_at, rm.id AS room_id
       FROM relationships r
       JOIN users u ON u.id = CASE WHEN r.user_a = ?1 THEN r.user_b ELSE r.user_a END
       LEFT JOIN rooms rm ON rm.direct_key = r.user_a || ':' || r.user_b
      WHERE r.user_a = ?1 OR r.user_b = ?1
      ORDER BY u.profile_name COLLATE NOCASE, u.id`,
  )
    .bind(me)
    .all<ListRow>();

  // Presence is shown to friends only: other rows never reach the cache.
  const friendIds = results.filter((r) => r.status === 'friends').map((r) => r.user_id);
  let online: Record<string, boolean> = {};
  if (friendIds.length > 0) {
    try {
      online = await hubStub(env, me).presenceOf(friendIds);
    } catch {
      online = {};
    }
  }
  const peer = (r: ListRow): Peer => ({
    userId: r.user_id,
    username: r.username,
    profileName: r.profile_name,
    avatarId: r.avatar_id,
    online: online[r.user_id] ?? false,
    roomId: r.room_id,
  });

  const out: FriendLists = { friends: [], incoming: [], outgoing: [], blocked: [] };
  // The blocked list is each user's own blocks; the relationship row only closes the room.
  const { results: blockedRows } = await env.DB.prepare(
    `SELECT u.id AS user_id, u.username, u.profile_name, u.avatar_id, rm.id AS room_id
       FROM user_blocks ub
       JOIN users u ON u.id = ub.blocked_id
       LEFT JOIN rooms rm ON rm.direct_key = CASE WHEN ub.blocker_id < ub.blocked_id
         THEN ub.blocker_id || ':' || ub.blocked_id ELSE ub.blocked_id || ':' || ub.blocker_id END
      WHERE ub.blocker_id = ?1
      ORDER BY u.profile_name COLLATE NOCASE, u.id`,
  )
    .bind(me)
    .all<Pick<ListRow, 'user_id' | 'username' | 'profile_name' | 'avatar_id' | 'room_id'>>();
  for (const r of blockedRows) {
    out.blocked.push({
      userId: r.user_id,
      username: r.username,
      profileName: r.profile_name,
      avatarId: r.avatar_id,
      online: false,
      roomId: r.room_id,
    });
  }
  for (const r of results) {
    if (r.status === 'friends') out.friends.push(peer(r));
    else if (r.status === 'pending') {
      if (r.requested_by === me) out.outgoing.push(peer(r));
      else if (r.declined_at === null) out.incoming.push(peer(r));
    }
  }
  return out;
}
