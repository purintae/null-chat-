import { Hono } from 'hono';
import type { ActivityActor, ActivityItem, ActivityPage } from '../../shared/activity';
import { requireSession } from '../auth/session';
import type { AppEnv } from '../env';

export const activityRoutes = new Hono<AppEnv>();

activityRoutes.use('/activity', requireSession);
activityRoutes.use('/activity/*', requireSession);

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 50;

const hubOf = (c: { env: AppEnv['Bindings'] }, userId: string) =>
  c.env.USER_HUB.get(c.env.USER_HUB.idFromName(userId));

interface ActorRow {
  id: string;
  username: string;
  profile_name: string;
  avatar_id: string | null;
  status: string | null;
}

/** Names and friendship for a set of users in one query. Missing ids are deleted accounts. */
async function loadActors(env: AppEnv['Bindings'], me: string, ids: string[]): Promise<Map<string, ActivityActor>> {
  const out = new Map<string, ActivityActor>();
  if (ids.length === 0) return out;
  const marks = ids.map((_, i) => `?${i + 2}`).join(', ');
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.username, u.profile_name, u.avatar_id, r.status
       FROM users u
       LEFT JOIN relationships r
         ON r.user_a = CASE WHEN u.id < ?1 THEN u.id ELSE ?1 END
        AND r.user_b = CASE WHEN u.id < ?1 THEN ?1 ELSE u.id END
      WHERE u.id IN (${marks})`,
  )
    .bind(me, ...ids)
    .all<ActorRow>();
  for (const r of results) {
    out.set(r.id, {
      userId: r.id,
      username: r.username,
      profileName: r.profile_name,
      avatarId: r.avatar_id,
      isFriend: r.status === 'friends',
    });
  }
  return out;
}

interface OpenRequest {
  requested_by: string;
  created_at: number;
  declined_at: number | null;
}

/**
 * Requests to me that D1 still holds as pending, from accounts that exist and are not disabled. Only these may show as
 * open in the list: a requester who blocked me since (the row became a block) or whose account is
 * gone (the row went with it) or disabled leaves no open request behind, so neither can be told apart.
 */
async function openRequests(env: AppEnv['Bindings'], me: string): Promise<OpenRequest[]> {
  const { results } = await env.DB.prepare(
    `SELECT r.requested_by, r.created_at, r.declined_at FROM relationships r
       JOIN users u ON u.id = r.requested_by AND u.disabled_at IS NULL
      WHERE (r.user_a = ?1 OR r.user_b = ?1) AND r.status = 'pending' AND r.requested_by != ?1`,
  )
    .bind(me)
    .all<OpenRequest>();
  return results;
}

/** Requests that arrived before the log existed: one hub call; the hub skips what it already holds. */
async function backfillRequests(env: AppEnv['Bindings'], me: string, open: OpenRequest[]): Promise<void> {
  const waiting = open.filter((r) => r.declined_at === null);
  if (waiting.length === 0) return;
  try {
    await hubOf({ env }, me).activityBackfill(
      waiting.map((r) => ({ requesterId: r.requested_by, createdAt: r.created_at })),
    );
  } catch {
    // the list still loads without the backfill
  }
}

activityRoutes.get('/activity', async (c) => {
  const me = c.get('user').id;
  const rawLimit = Number(c.req.query('limit') ?? DEFAULT_LIMIT);
  const limit = Number.isFinite(rawLimit) ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(rawLimit))) : DEFAULT_LIMIT;
  const rawBefore = c.req.query('before');
  const before = rawBefore === undefined ? null : Number(rawBefore);
  if (before !== null && !Number.isSafeInteger(before)) return c.json({ error: 'invalid' }, 400);
  const rawBeforeId = c.req.query('beforeId');
  if (rawBeforeId !== undefined && (before === null || rawBeforeId === '' || rawBeforeId.length > 64)) {
    return c.json({ error: 'invalid' }, 400);
  }
  const beforeId = rawBeforeId ?? null;

  const open = await openRequests(c.env, me);
  // Only the first page can hold requests the log has not seen yet.
  if (before === null) await backfillRequests(c.env, me, open);

  // The hub leaves out open requests D1 no longer holds (in the page and in `unseen`), so a page is
  // never short and the client's cursor (its last item) stays right.
  const page = await hubOf(c, me).activityPage(before, limit, beforeId, [...new Set(open.map((r) => r.requested_by))]);
  const actors = await loadActors(
    c.env,
    me,
    [...new Set(page.rows.flatMap((r) => (r.actorUserId ? [r.actorUserId] : [])))],
  );
  const now = Date.now();
  const items: ActivityItem[] = page.rows.map((r) => {
    const expired =
      r.kind === 'login.request' && r.resolution === null && (r.data.expiresAt ?? Infinity) <= now;
    return {
      id: r.id,
      kind: r.kind,
      createdAt: r.createdAt,
      actor: r.actorUserId
        ? (actors.get(r.actorUserId) ?? { userId: r.actorUserId, username: '', profileName: '', avatarId: null, isFriend: false })
        : null,
      refId: r.refId,
      data: r.data,
      resolution: expired ? 'expired' : r.resolution,
      resolvedAt: expired ? (r.data.expiresAt ?? null) : r.resolvedAt,
    };
  });
  const body: ActivityPage = { items, seenAt: page.seenAt, unseen: page.unseen, hasMore: page.hasMore };
  return c.json(body);
});

activityRoutes.post('/activity/seen', async (c) => {
  let at: unknown;
  try {
    at = ((await c.req.json()) as { at?: unknown }).at;
  } catch {
    return c.json({ error: 'invalid_body' }, 400);
  }
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0) return c.json({ error: 'invalid_body' }, 400);
  // Never beyond the server clock, so a fast device clock cannot hide later items.
  await hubOf(c, c.get('user').id).activityMarkSeen(Math.min(at, Date.now()));
  return c.body(null, 204);
});
