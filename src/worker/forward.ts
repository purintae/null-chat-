import { Hono } from 'hono';
import { MESSAGE_MAX } from '../shared/limits';
import { firstUrl } from '../shared/links';
import { selectedContent, type Snapshot, type StartForward, type ForwardResult } from '../shared/forward';
import type { AppEnv, Env } from './env';
import { requireSession } from './auth/session';
import { deleteAttachments } from './files/service';

const DAY = 86_400_000;
const WINDOW = 60_000;
const stub = (env: Env, id: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(id));
const uuid = () => crypto.randomUUID();
const member = (env: Env, owner: string, room: string) =>
  env.DB.prepare("SELECT 1 FROM room_members m JOIN rooms r ON r.id=m.room_id WHERE m.user_id=? AND r.id=? AND r.kind='direct'")
    .bind(owner, room)
    .first();

interface Reservation {
  room: string;
  message: string;
  note: string;
  files: string;
  settled: number;
}
interface Session {
  snapshot: string;
  source: string;
}

function ids(s: Snapshot) {
  const result = s.attachments.map((a) => a.id);
  if (s.linkPreview?.image) result.push(s.linkPreview.image.id);
  return result;
}

// Only copy server-side metadata. A pin has no room and cannot be downloaded.
// Aliases keep the original uploader so account deletion revokes the entire chain.
async function copyFiles(env: Env, snapshot: Snapshot, refs: string[], room: string | null, message: string) {
  const files = ids(snapshot);
  if (!files.length) return true;
  const db = env.DB;
  const statements = files.map((id, i) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO attachments
       (id,room_id,uploader_id,purpose,kind,r2_key,thumb_key,mime,size,thumb_size,name,width,height,duration_ms,placeholder,status,message_id,created_at)
     SELECT ?,?,uploader_id,?,kind,r2_key,thumb_key,mime,size,thumb_size,name,width,height,duration_ms,NULL,'attached',?,?
     FROM attachments WHERE id=? AND status='attached' AND deleted_at IS NULL`,
      )
      .bind(refs[i], room, room ? (i < snapshot.attachments.length ? 'message' : 'preview') : 'pin', message, Date.now(), id),
  );
  statements.push(
    db
      .prepare('SELECT id FROM attachments WHERE id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL')
      .bind(JSON.stringify(refs)),
  );
  const batch = await db.batch<{ id: string }>(statements);
  const present = new Set(batch.at(-1)!.results.map((row) => row.id));
  if (snapshot.attachments.some((_, i) => !present.has(refs[i]!))) return false;
  snapshot.attachments = snapshot.attachments.map((a, i) => ({ ...a, id: refs[i]!, placeholder: null }));
  if (snapshot.linkPreview?.image) {
    const id = refs.at(-1)!;
    snapshot.linkPreview.image = present.has(id) ? { ...snapshot.linkPreview.image, id } : null;
  }
  return true;
}

async function close(env: Env, token: string, login: string) {
  // Remove the capability before releasing its pins. Never delete a committed room reference here.
  const row = await env.DB.prepare('DELETE FROM forward_sessions WHERE id=? AND login=? RETURNING id').bind(token, login).first();
  if (!row) return;
  const pins = await env.DB.prepare("SELECT id FROM attachments WHERE purpose='pin' AND message_id=? AND deleted_at IS NULL")
    .bind(token)
    .all<{ id: string }>();
  if (pins.results.length)
    await deleteAttachments(
      env,
      pins.results.map((p) => p.id),
    );
}

export const forwardRoutes = new Hono<AppEnv>();
forwardRoutes.post('/rooms/:room/forward', requireSession, async (c) => {
  const source = c.req.param('room');
  const owner = c.get('user').id;
  const b = await c.req.json<StartForward>().catch(() => null);
  if (
    !b ||
    typeof b.messageId !== 'string' ||
    (b.attachmentId !== undefined && (!b.attachmentId || typeof b.attachmentId !== 'string')) ||
    typeof b.note !== 'string' ||
    b.note.length > MESSAGE_MAX ||
    !(await member(c.env, owner, source))
  ) {
    return c.json({ error: 'invalid' }, 400);
  }
  const m = await stub(c.env, source).forwardSource(owner, b.messageId);
  if (!m) return c.json({ status: 'deleted' });
  if (m.editedAt !== b.editedAt || m.text !== b.text) return c.json({ status: 'changed', message: m });
  const snapshot: Snapshot = { ...selectedContent(m, b.attachmentId), note: b.note.trim() };
  if (b.attachmentId && !snapshot.attachments.length) return c.json({ status: 'missing' });
  if (snapshot.linkPreview?.url !== firstUrl(snapshot.text ?? '')) snapshot.linkPreview = null;
  const token = uuid();
  const refs = ids(snapshot).map(uuid);
  try {
    if (!(await copyFiles(c.env, snapshot, refs, null, token))) {
      await deleteAttachments(c.env, refs);
      return c.json({ status: 'missing' });
    }
    await c.env.DB.prepare('INSERT INTO forward_sessions(id,owner,login,source,snapshot,expires) VALUES(?,?,?,?,?,?)')
      .bind(token, owner, c.get('sessionId'), source, JSON.stringify(snapshot), Date.now() + DAY)
      .run();
  } catch (err) {
    if (refs.length) await deleteAttachments(c.env, refs);
    throw err;
  }
  return c.json({ status: 'ready', token });
});

forwardRoutes.delete('/forward/:token', requireSession, async (c) => {
  await close(c.env, c.req.param('token'), c.get('sessionId'));
  return c.body(null, 204);
});

// One D1 transaction across every device of this account. Duplicate reservations survive a window reset.
async function reserve(env: Env, owner: string, token: string, room: string, count: number) {
  const now = Date.now();
  const cap = Number(env.FORWARD_PER_MINUTE);
  const limit = Number.isSafeInteger(cap) && cap > 0 ? cap : 60;
  const db = env.DB;
  const [window, , delivery] = await db.batch([
    db
      .prepare(
        `INSERT INTO forward_windows(owner,started) VALUES(?,?)
      ON CONFLICT(owner) DO UPDATE SET started=CASE WHEN started<=? AND NOT EXISTS (
        SELECT 1 FROM forward_deliveries WHERE token=? AND room=?
      ) THEN excluded.started ELSE started END
      RETURNING started`,
      )
      .bind(owner, now, now - WINDOW, token, room),
    db
      .prepare(
        `INSERT OR IGNORE INTO forward_deliveries(token,room,owner,charged,message,note,files)
      SELECT ?,?,?,MAX(?,started),?,?,? FROM forward_windows w WHERE w.owner=? AND
      (SELECT COUNT(*) FROM forward_deliveries d WHERE d.owner=w.owner AND d.charged>=w.started) < ?`,
      )
      .bind(token, room, owner, now, uuid(), uuid(), JSON.stringify(Array.from({ length: count }, uuid)), owner, limit),
    db.prepare('SELECT * FROM forward_deliveries WHERE token=? AND room=?').bind(token, room),
  ]);
  return {
    row: delivery!.results[0] as unknown as Reservation | undefined,
    retryAfterMs: Math.max(1, Number((window!.results[0] as { started: number }).started) + WINDOW - Date.now()),
  };
}

async function send(env: Env, token: string, login: string, owner: string, room: string): Promise<ForwardResult> {
  const session = await env.DB.prepare(
    'UPDATE forward_sessions SET expires=? WHERE id=? AND owner=? AND login=? AND expires>? RETURNING snapshot,source',
  )
    .bind(Date.now() + DAY, token, owner, login, Date.now())
    .first<Session>();
  if (!session) return { status: 'expired' };
  if (room === session.source || !(await member(env, owner, room))) return { status: 'failed' };
  const target = stub(env, room);
  const snapshot = JSON.parse(session.snapshot) as Snapshot;
  const { row, retryAfterMs } = await reserve(env, owner, token, room, ids(snapshot).length);
  if (!row) return { status: 'wait', retryAfterMs };
  if (row.settled || (await target.messageInfo(row.message))) return { status: 'sent' };
  if (!(await target.canSend(owner))) return { status: 'failed' };
  const refs: string[] = JSON.parse(row.files);
  if (!(await copyFiles(env, snapshot, refs, room, row.message))) {
    if (await target.messageInfo(row.message)) return { status: 'sent' };
    await deleteAttachments(env, refs);
    return { status: 'missing' };
  }
  // A lost RPC result can mean the transaction committed. Preserve aliases until reconciliation.
  if (!(await target.forward(owner, row.message, row.note, snapshot))) return { status: 'failed' };
  await env.DB.prepare('UPDATE forward_deliveries SET settled=1 WHERE token=? AND room=?').bind(token, room).run();
  return { status: 'sent' };
}

// A missing original stops the queue. Check outstanding receipts without starting new sends.
forwardRoutes.get('/forward/:token/:room', requireSession, async (c) => {
  const { token, room } = c.req.param();
  const row = await c.env.DB.prepare(
    `SELECT d.message, d.settled FROM forward_deliveries d
    JOIN forward_sessions s ON s.id=d.token
    WHERE s.id=? AND s.login=? AND s.owner=? AND s.expires>? AND d.room=?`,
  )
    .bind(token, c.get('sessionId'), c.get('user').id, Date.now(), room)
    .first<Pick<Reservation, 'message' | 'settled'>>();
  c.header('Cache-Control', 'no-store');
  return c.json({ sent: !!row && (row.settled === 1 || !!(await stub(c.env, room).messageInfo(row.message))) });
});

forwardRoutes.post('/forward/:token/:room', requireSession, async (c) => {
  const { token, room } = c.req.param();
  return c.json(await send(c.env, token, c.get('sessionId'), c.get('user').id, room));
});

/** A closed browser cannot reliably send DELETE. Reconcile uncertain commits before collecting aliases. */
export async function cleanForwards(env: Env, now: number) {
  const db = env.DB;
  const [, , , pins, pending] = await db.batch([
    db.prepare('DELETE FROM forward_sessions WHERE expires<=?').bind(now),
    db.prepare('DELETE FROM forward_windows WHERE started<?').bind(now - DAY),
    db
      .prepare(
        `DELETE FROM forward_deliveries WHERE charged<? AND (settled=1 OR files='[]')
      AND token NOT IN (SELECT id FROM forward_sessions)`,
      )
      .bind(now - DAY),
    // Include interrupted close operations, but leave an in-progress snapshot time to register.
    db
      .prepare(
        `SELECT id FROM attachments WHERE purpose='pin' AND deleted_at IS NULL AND created_at<?
      AND message_id NOT IN (SELECT id FROM forward_sessions) LIMIT 500`,
      )
      .bind(now - WINDOW),
    db
      .prepare(
        `SELECT room,message,files FROM forward_deliveries WHERE settled=0 AND charged<?
      AND token NOT IN (SELECT id FROM forward_sessions) LIMIT 8`,
      )
      .bind(now - DAY),
  ]);
  const orphanIds = (pins!.results as { id: string }[]).map((r) => r.id);
  const receipts = [];
  for (const row of pending!.results as unknown as Reservation[]) {
    if (!(await stub(env, row.room).messageInfo(row.message))) orphanIds.push(...JSON.parse(row.files));
    receipts.push(db.prepare('DELETE FROM forward_deliveries WHERE room=? AND message=?').bind(row.room, row.message));
  }
  await deleteAttachments(env, orphanIds);
  if (receipts.length) await db.batch(receipts);
}
