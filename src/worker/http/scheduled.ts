import { Hono, type Context } from 'hono';
import type { ScheduledMessage } from '../../shared/protocol';
import { requireSession } from '../auth/session';
import { UUID_RE } from '../do/chatroom';
import { restoringKey, type ScheduleReason, type ScheduleResult } from '../do/schedule';
import type { UserHub } from '../do/userhub';
import type { AppEnv } from '../env';

export const scheduledRoutes = new Hono<AppEnv>();

const LIST = '/rooms/:id/scheduled';
const ONE = '/rooms/:id/scheduled/:messageId';

const STATUS = { invalid: 400, not_allowed: 403, not_found: 404, full: 409, sent: 409, unavailable: 503 } as const;

const refuse = (c: Context<AppEnv>, reason: ScheduleReason) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ error: reason }, STATUS[reason]);
};

/**
 * Asks the caller's own hub, once D1 says that they are in the room. A hub or a D1 that fails is `unavailable`,
 * never `not_found`: the app must not take a message it could not ask about for one that no longer waits.
 *
 * A `write` is `unavailable` too while the hub is being restored: what it holds may have been sent or cancelled
 * since, and what it is told now would be undone, or held, when the restore ends.
 */
async function answer(
  c: Context<AppEnv>,
  kind: 'read' | 'write',
  act: (hub: DurableObjectStub<UserHub>, userId: string, roomId: string, peerId: string | null) => Promise<ScheduleResult>,
) {
  const me = c.get('user').id;
  const roomId = c.req.param('id')!;
  let result: ScheduleResult;
  try {
    // One read is the permission check, who the message is for, and whether the hub is being restored.
    const { results } = await c.env.DB.prepare(
      `SELECT user_id, EXISTS (SELECT 1 FROM app_state WHERE key = ?2) AS restoring
         FROM room_members WHERE room_id = ?1`,
    )
      .bind(roomId, restoringKey(me))
      .all<{ user_id: string; restoring: number }>();
    if (!results.some((r) => r.user_id === me)) return refuse(c, 'not_found');
    if (kind === 'write' && results[0]!.restoring) return refuse(c, 'unavailable');
    const peerId = results.find((r) => r.user_id !== me)?.user_id ?? null;
    result = await act(c.env.USER_HUB.get(c.env.USER_HUB.idFromName(me)), me, roomId, peerId);
  } catch {
    return refuse(c, 'unavailable');
  }
  if (!result.ok) return refuse(c, result.reason);
  c.header('Cache-Control', 'no-store');
  return c.json<{ items: ScheduledMessage[] }>({ items: result.items });
}

const body = async (c: Context<AppEnv>): Promise<Record<string, unknown> | null> => {
  const v: unknown = await c.req.json().catch(() => null);
  return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
};

/** The message id, or null for one that no hub should be asked about. */
const messageId = (c: Context<AppEnv>): string | null => {
  const id = c.req.param('messageId')!;
  return UUID_RE.test(id) ? id : null;
};

scheduledRoutes.get(LIST, requireSession, (c) =>
  answer(c, 'read', async (hub, _me, roomId) => ({ ok: true, items: await hub.scheduleList(roomId) })),
);

scheduledRoutes.put(ONE, requireSession, async (c) => {
  const id = messageId(c);
  const b = await body(c);
  const replyToId = b?.replyToId ?? null;
  if (
    !id || !b || typeof b.text !== 'string' || typeof b.sendAt !== 'number' ||
    (replyToId !== null && (typeof replyToId !== 'string' || !replyToId || replyToId.length > 64))
  ) {
    return refuse(c, 'invalid');
  }
  const { text, sendAt } = b as { text: string; sendAt: number };
  return answer(c, 'write', (hub, me, roomId, peerId) => hub.schedulePut(me, { id, roomId, peerId, text, replyToId, sendAt }));
});

scheduledRoutes.patch(ONE, requireSession, async (c) => {
  const id = messageId(c);
  const b = await body(c);
  if (!id || !b) return refuse(c, 'invalid');
  const { text, sendAt } = b;
  if ((text !== undefined && typeof text !== 'string') || (sendAt !== undefined && typeof sendAt !== 'number')) {
    return refuse(c, 'invalid');
  }
  return answer(c, 'write', (hub, me, roomId) => hub.schedulePatch(me, roomId, id, { text, sendAt }));
});

scheduledRoutes.delete(ONE, requireSession, async (c) => {
  const id = messageId(c);
  if (!id) return refuse(c, 'invalid');
  return answer(c, 'write', (hub, me, roomId) => hub.scheduleCancel(me, roomId, id));
});

scheduledRoutes.post(`${ONE}/send`, requireSession, async (c) => {
  const id = messageId(c);
  if (!id) return refuse(c, 'invalid');
  return answer(c, 'write', (hub, me, roomId) => hub.scheduleSendNow(me, roomId, id));
});
