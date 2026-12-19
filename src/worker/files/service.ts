import { kindFor, sniffMime, type Attachment, type AttachmentKind } from '../../shared/files';
import {
  ATTACHMENTS_PER_MESSAGE,
  FILE_MAX_BYTES,
  ORPHAN_UPLOAD_TTL_MS,
  PLACEHOLDER_MAX_CHARS,
  STORAGE_BLOCK_BYTES,
  STORAGE_WARN_BYTES,
  THUMB_MAX_BYTES,
} from '../../shared/limits';
import type { Env } from '../env';

/** D1 allows 100 bound variables a statement; ids are bound in chunks under that. */
const ID_CHUNK = 90;
/** R2 `delete` takes up to 1000 keys. */
const R2_DELETE_CHUNK = 1000;
/** Orphans handled in one cron run (subrequest budget). */
const ORPHANS_PER_RUN = 500;
const THUMB_MIMES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
/** The placeholder is shown as an image source on every member's device: only an inline image, never a URL. */
const PLACEHOLDER_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const WARNED_KEY = 'storage_warned';

export const blobKey = (roomId: string, id: string): string => `m/${roomId}/${id}`;
export const thumbKey = (roomId: string, id: string): string => `m/${roomId}/${id}.t`;

export interface AttachmentRow extends Record<string, unknown> {
  id: string;
  room_id: string | null;
  uploader_id: string;
  purpose: string;
  kind: AttachmentKind;
  r2_key: string;
  thumb_key: string | null;
  mime: string;
  size: number;
  thumb_size: number;
  name: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  placeholder: string | null;
  status: 'uploading' | 'ready' | 'attached';
  message_id: string | null;
  created_at: number;
  deleted_at: number | null;
}

const toAttachment = (r: AttachmentRow): Attachment => ({
  id: r.id,
  kind: r.kind,
  mime: r.mime,
  size: r.size,
  name: r.name,
  width: r.width,
  height: r.height,
  durationMs: r.duration_ms,
  placeholder: r.placeholder,
  hasThumb: r.thumb_key !== null && r.thumb_size > 0,
});

const sizeOf = (v: string | undefined, fallback: number): number => {
  const n = v === undefined || !/^\d+$/.test(v) ? NaN : Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
};

/** The caps in force: the env var of the same name when set to a positive integer, else the default. */
export function storageLimits(env: Env): { warnBytes: number; blockBytes: number } {
  return {
    warnBytes: sizeOf(env.STORAGE_WARN_BYTES, STORAGE_WARN_BYTES),
    blockBytes: sizeOf(env.STORAGE_BLOCK_BYTES, STORAGE_BLOCK_BYTES),
  };
}

const USED_SQL = 'SELECT COALESCE(SUM(bytes), 0) FROM (SELECT MAX(size + thumb_size) AS bytes FROM attachments WHERE deleted_at IS NULL GROUP BY r2_key)';

/** Bytes in use, counted from D1 (the reservation made at create, plus thumbs once uploaded). */
export async function storageUsed(env: Env): Promise<number> {
  const row = await env.DB.prepare(`SELECT (${USED_SQL}) AS n`).first<{ n: number }>();
  return row?.n ?? 0;
}

// ---- the warning: once per crossing -------------------------------------------------------------

/** After usage grew: at or past the warn level, tell every active admin once (`app_state.storage_warned`). */
async function warnIfCrossed(env: Env): Promise<void> {
  const { warnBytes } = storageLimits(env);
  if ((await storageUsed(env)) < warnBytes) return;
  const claimed = await env.DB.prepare("INSERT OR IGNORE INTO app_state (key, value) VALUES (?, ?)")
    .bind(WARNED_KEY, String(Date.now()))
    .run();
  if (claimed.meta.changes === 0) return;
  const { results } = await env.DB.prepare('SELECT id FROM users WHERE is_admin = 1 AND disabled_at IS NULL').all<{ id: string }>();
  const sent = await Promise.allSettled(
    results.map((a) =>
      env.USER_HUB.get(env.USER_HUB.idFromName(a.id)).activityAdd({ kind: 'admin.storage', actorUserId: null, refId: null }),
    ),
  );
  // Nobody could be told: let the next upload try again instead of staying silent for good.
  if (sent.length > 0 && sent.every((s) => s.status === 'rejected')) {
    await env.DB.prepare('DELETE FROM app_state WHERE key = ?').bind(WARNED_KEY).run();
  }
}

/** After usage shrank: below the warn level the flag is cleared, so a later crossing warns again. */
async function rearmIfBelow(env: Env): Promise<void> {
  const { warnBytes } = storageLimits(env);
  if ((await storageUsed(env)) < warnBytes) await env.DB.prepare('DELETE FROM app_state WHERE key = ?').bind(WARNED_KEY).run();
}

async function growthSideEffects(env: Env): Promise<void> {
  try {
    await warnIfCrossed(env);
  } catch (err) {
    console.error(JSON.stringify({ event: 'storage-warn-failed', error: String(err) }));
  }
}

// ---- create --------------------------------------------------------------------------------------

export interface CreateInput {
  kind: AttachmentKind;
  mime: string;
  size: number;
  name: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  placeholder: string | null;
  hasThumb: boolean;
}

const optInt = (v: unknown, max: number): number | null | undefined =>
  v === undefined || v === null ? null : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max ? v : undefined;

/** Parses a create body; `'too_large'` when the declared size is over the cap, null when it is malformed. */
export function parseCreate(b: unknown): CreateInput | 'too_large' | null {
  if (typeof b !== 'object' || b === null) return null;
  const o = b as Record<string, unknown>;
  if (o.kind !== 'image' && o.kind !== 'video' && o.kind !== 'file') return null;
  if (typeof o.mime !== 'string' || o.mime === '' || o.mime.length > 127) return null;
  if (typeof o.size !== 'number' || !Number.isSafeInteger(o.size) || o.size <= 0) return null;
  if (o.size > FILE_MAX_BYTES) return 'too_large';
  if (o.name !== undefined && o.name !== null && (typeof o.name !== 'string' || o.name.length > 255)) return null;
  const width = optInt(o.width, 100_000);
  const height = optInt(o.height, 100_000);
  const durationMs = optInt(o.durationMs, 31_536_000_000);
  if (width === undefined || height === undefined || durationMs === undefined) return null;
  if (o.placeholder !== undefined && o.placeholder !== null && (typeof o.placeholder !== 'string' || o.placeholder.length > PLACEHOLDER_MAX_CHARS || !PLACEHOLDER_RE.test(o.placeholder))) {
    return null;
  }
  if (typeof o.hasThumb !== 'boolean') return null;
  return {
    kind: o.kind,
    mime: o.mime,
    size: o.size,
    name: typeof o.name === 'string' && o.name !== '' ? o.name : null,
    width,
    height,
    durationMs,
    placeholder: typeof o.placeholder === 'string' && o.placeholder !== '' ? o.placeholder : null,
    hasThumb: o.hasThumb,
  };
}

/**
 * Creates the row and reserves its declared size in the same statement, so two uploads racing for the
 * last bytes cannot both fit. Null when it would pass the block level.
 */
export async function createAttachment(env: Env, userId: string, roomId: string, i: CreateInput): Promise<string | null> {
  const id = crypto.randomUUID();
  const res = await env.DB.prepare(
    `INSERT INTO attachments (id, room_id, uploader_id, purpose, kind, r2_key, thumb_key, mime, size, name, width, height,
                              duration_ms, placeholder, status, created_at)
     SELECT ?1, ?2, ?3, 'message', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'uploading', ?14
      WHERE (${USED_SQL}) + ?8 <= ?15`,
  )
    .bind(
      id, roomId, userId, i.kind, blobKey(roomId, id), i.hasThumb ? thumbKey(roomId, id) : null, i.mime, i.size, i.name,
      i.width, i.height, i.durationMs, i.placeholder, Date.now(), storageLimits(env).blockBytes,
    )
    .run();
  if (res.meta.changes === 0) return null;
  await growthSideEffects(env);
  return id;
}

// ---- upload --------------------------------------------------------------------------------------

export type UploadResult =
  | { ok: true }
  | { ok: false; status: 404 | 409 | 413 | 415 | 507; error: string };

const fail = (status: 404 | 409 | 413 | 415 | 507, error: string): UploadResult => ({ ok: false, status, error });

/** `Content-Length` as a number, or null when missing or not a plain integer. */
function declaredLength(req: Request): number | null {
  const h = req.headers.get('Content-Length');
  return h !== null && /^\d{1,15}$/.test(h) ? Number(h) : null;
}

async function ownRow(env: Env, userId: string, id: string): Promise<AttachmentRow | null> {
  return env.DB.prepare('SELECT * FROM attachments WHERE id = ? AND uploader_id = ? AND deleted_at IS NULL')
    .bind(id, userId)
    .first<AttachmentRow>();
}

/** Streams the body into R2 through a fixed-length stream: a body that is not exactly `len` bytes fails the put. */
async function streamInto(env: Env, key: string, req: Request, len: number, firstUpload: boolean, contentType?: string): Promise<boolean> {
  if (!req.body) return false;
  const fixed = new FixedLengthStream(len);
  // The copy is awaited (and its failure swallowed) so a body of the wrong length never leaves a dangling rejection.
  const copy = req.body.pipeTo(fixed.writable).then(
    () => true,
    () => false,
  );
  try {
    await env.FILES.put(key, fixed.readable, contentType ? { httpMetadata: { contentType } } : undefined);
    return await copy;
  } catch {
    await copy;
    // A failed put stores nothing, so a re-upload leaves the earlier good object alone.
    if (firstUpload) await env.FILES.delete(key).catch(() => undefined);
    return false;
  }
}

/** The first bytes and the size R2 actually holds, in one read. */
async function headOf(env: Env, key: string): Promise<{ head: Uint8Array; size: number } | null> {
  const o = await env.FILES.get(key, { range: { offset: 0, length: 16 } });
  return o ? { head: new Uint8Array(await o.arrayBuffer()), size: o.size } : null;
}

export async function receiveBlob(env: Env, userId: string, id: string, req: Request): Promise<UploadResult> {
  const row = await ownRow(env, userId, id);
  if (!row || row.purpose !== 'message') return fail(404, 'not_found');
  if (row.status === 'attached') return fail(409, 'already_attached');
  const len = declaredLength(req);
  // Before any R2 call: the length must be there, within the cap, and the one declared at create.
  if (len === null || len > FILE_MAX_BYTES || len !== row.size) return fail(413, 'bad_length');
  if (!(await streamInto(env, row.r2_key, req, len, row.status === 'uploading'))) return fail(413, 'bad_length');

  const stored = await headOf(env, row.r2_key);
  if (!stored || stored.size !== row.size) {
    if (row.status === 'uploading') await env.FILES.delete(row.r2_key).catch(() => undefined);
    return fail(413, 'bad_length');
  }
  const mime = sniffMime(stored.head) ?? 'application/octet-stream';
  const res = await env.DB.prepare(
    "UPDATE attachments SET mime = ?, kind = ?, size = ?, status = 'ready' WHERE id = ? AND deleted_at IS NULL AND status != 'attached'",
  )
    .bind(mime, kindFor(row.kind, mime), stored.size, id)
    .run();
  if (res.meta.changes === 0) {
    // Deleted meanwhile: its purge may have run before our put, so remove what we wrote. Attached meanwhile: leave it.
    const now = await env.DB.prepare('SELECT deleted_at FROM attachments WHERE id = ?').bind(id).first<{ deleted_at: number | null }>();
    if (!now || now.deleted_at !== null) await env.FILES.delete(row.r2_key).catch(() => undefined);
    return fail(404, 'not_found');
  }
  return { ok: true };
}

export async function receiveThumb(env: Env, userId: string, id: string, req: Request): Promise<UploadResult> {
  const row = await ownRow(env, userId, id);
  if (!row || row.purpose !== 'message' || row.thumb_key === null) return fail(404, 'not_found');
  if (row.status === 'attached') return fail(409, 'already_attached');
  const len = declaredLength(req);
  if (len === null || len <= 0 || len > THUMB_MAX_BYTES) return fail(413, 'bad_length');
  const type = (req.headers.get('Content-Type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!THUMB_MIMES.has(type)) return fail(415, 'unsupported_type');
  if (!(await streamInto(env, row.thumb_key, req, len, row.thumb_size === 0, type))) return fail(413, 'bad_length');

  const stored = await headOf(env, row.thumb_key);
  const wrongBytes = !stored || stored.size !== len || sniffMime(stored.head) !== type;
  // A refused re-upload must not take the earlier good thumb with it.
  if (wrongBytes) {
    if (row.thumb_size === 0) await env.FILES.delete(row.thumb_key).catch(() => undefined);
    return fail(stored && stored.size === len ? 415 : 413, stored && stored.size === len ? 'unsupported_type' : 'bad_length');
  }
  // Count the thumb now, unless that passes the block level.
  const res = await env.DB.prepare(
    `UPDATE attachments SET thumb_size = ?1
      WHERE id = ?2 AND deleted_at IS NULL AND (${USED_SQL}) - thumb_size + ?1 <= ?3`,
  )
    .bind(len, id, storageLimits(env).blockBytes)
    .run();
  if (res.meta.changes === 0) {
    if (row.thumb_size === 0) await env.FILES.delete(row.thumb_key).catch(() => undefined);
    return fail(507, 'storage_full');
  }
  await growthSideEffects(env);
  return { ok: true };
}

// ---- sending -------------------------------------------------------------------------------------

/**
 * One D1 query for every id of a send. Returns the attachments in the order of `ids`, or null when
 * anything is off: too many, a duplicate, missing or deleted, someone else's, another room's, or neither
 * `ready` nor already attached to this very message (a retried send).
 */
export async function resolveAttachments(
  env: Env,
  userId: string,
  roomId: string,
  messageId: string,
  ids: string[],
): Promise<{ files: Attachment[]; readyIds: string[] } | null> {
  if (ids.length === 0 || ids.length > ATTACHMENTS_PER_MESSAGE || new Set(ids).size !== ids.length) return null;
  const { results } = await env.DB.prepare(`SELECT * FROM attachments WHERE id IN (${ids.map(() => '?').join(',')})`)
    .bind(...ids)
    .all<AttachmentRow>();
  const byId = new Map(results.map((r) => [r.id, r]));
  const out: Attachment[] = [];
  const readyIds: string[] = [];
  for (const id of ids) {
    const r = byId.get(id);
    if (
      !r ||
      r.deleted_at !== null ||
      r.uploader_id !== userId ||
      r.room_id !== roomId ||
      r.purpose !== 'message' ||
      !(r.status === 'ready' || (r.status === 'attached' && r.message_id === messageId))
    ) {
      return null;
    }
    out.push(toAttachment(r));
    if (r.status === 'ready') readyIds.push(r.id);
  }
  return { files: out, readyIds };
}

/**
 * Before the room stores the message: the files now belong to it (servable to the room). Returns the ids THIS call
 * moved from `ready`; a file another send took first is not among them, which is how a double send is caught.
 */
export async function markAttached(env: Env, userId: string, messageId: string, ids: string[]): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `UPDATE attachments SET status = 'attached', message_id = ?1
      WHERE uploader_id = ?2 AND deleted_at IS NULL AND status = 'ready' AND id IN (${ids.map(() => '?').join(',')})
      RETURNING id`,
  )
    .bind(messageId, userId, ...ids)
    .all<{ id: string }>();
  return results.map((r) => r.id);
}

/** How many of `ids` are attached to this very message (an overlapping attempt of the same send flipped them). */
export async function attachedTo(env: Env, messageId: string, ids: string[]): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM attachments
      WHERE message_id = ? AND status = 'attached' AND deleted_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`,
  )
    .bind(messageId, ...ids)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** The send failed: the rows this attempt flipped (and only those) go back to `ready`. */
export async function revertAttached(env: Env, messageId: string, ids: string[]): Promise<void> {
  await env.DB.prepare(
    `UPDATE attachments SET status = 'ready', message_id = NULL
      WHERE message_id = ?1 AND status = 'attached' AND deleted_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`,
  )
    .bind(messageId, ...ids)
    .run();
}

// ---- link preview pictures -----------------------------------------------------------------------

export interface PreviewImageInput {
  roomId: string;
  /** The sender of the message: the picture goes with their account, like the files they send. */
  uploaderId: string;
  messageId: string;
  bytes: Uint8Array;
  /** What the bytes sniffed as (an inline image type). */
  mime: string;
  width: number | null;
  height: number | null;
}

/**
 * Keeps a copy of a link preview's picture (spec 7.6): a row of purpose `preview`, `attached` to its message
 * from the start (so the room's members can read it through `/api/files/:id`), and the bytes in R2. The row
 * reserves the bytes first, under the block level like any upload, so the picture counts in storage. Null when
 * there is no room left (the preview goes without a picture) or the put failed (the row is removed again).
 */
export async function storePreviewImage(env: Env, i: PreviewImageInput): Promise<string | null> {
  const id = crypto.randomUUID();
  const key = blobKey(i.roomId, id);
  const res = await env.DB.prepare(
    `INSERT INTO attachments (id, room_id, uploader_id, purpose, kind, r2_key, mime, size, width, height, status, message_id, created_at)
     SELECT ?1, ?2, ?3, 'preview', 'image', ?4, ?5, ?6, ?7, ?8, 'attached', ?9, ?10
      WHERE (${USED_SQL}) + ?6 <= ?11`,
  )
    .bind(id, i.roomId, i.uploaderId, key, i.mime, i.bytes.byteLength, i.width, i.height, i.messageId, Date.now(), storageLimits(env).blockBytes)
    .run();
  if (res.meta.changes === 0) return null;
  try {
    await env.FILES.put(key, i.bytes, { httpMetadata: { contentType: i.mime } });
  } catch (err) {
    console.error(JSON.stringify({ event: 'preview-image-put-failed', error: String(err).slice(0, 200) }));
    await deleteAttachments(env, [id]).catch(() => undefined);
    return null;
  }
  await growthSideEffects(env);
  return id;
}

// ---- profile photos ------------------------------------------------------------------------------

export const avatarKey = (userId: string, id: string): string => `a/${userId}/${id}`;
/** The crop screen sends one of these; GIF, HEIC, SVG and the rest are refused. */
const AVATAR_MIMES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp']);

export type AvatarResult =
  | { ok: true; avatarId: string }
  | { ok: false; status: 400 | 413 | 500 | 507; error: 'not_image' | 'too_large' | 'upload_failed' | 'storage_full' };

const avatarFail = (status: 400 | 413 | 500 | 507, error: 'not_image' | 'too_large' | 'upload_failed' | 'storage_full'): AvatarResult => ({
  ok: false,
  status,
  error,
});

/** The whole body, or `'too_large'` as soon as it passes `cap`: never holds more than `cap` bytes plus the chunk in hand. */
async function readCapped(req: Request, cap: number): Promise<Uint8Array | 'too_large'> {
  const declared = declaredLength(req);
  if (declared !== null && declared > cap) {
    await req.body?.cancel().catch(() => undefined);
    return 'too_large';
  }
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > cap) {
      await reader.cancel().catch(() => undefined);
      return 'too_large';
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/**
 * Deletes every live `attached` avatar row of mine that is not `users.avatar_id` (read in the same query). Being
 * stale is for good: a row only becomes `attached` in the same batch that makes it `users.avatar_id`, and no later
 * batch ever points back at it, so the rows read here are still stale when they are deleted. A parallel PUT's
 * `uploading` row is never among them.
 */
async function clearStaleAvatars(env: Env, userId: string): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT id FROM attachments
      WHERE uploader_id = ?1 AND purpose = 'avatar' AND status = 'attached' AND deleted_at IS NULL
        AND id IS NOT (SELECT avatar_id FROM users WHERE id = ?1)`,
  )
    .bind(userId)
    .all<{ id: string }>();
  await deleteAttachments(env, results.map((r) => r.id));
}

/** `clearStaleAvatars` after the change has committed: a failure is logged, and the next PUT or DELETE clears every stale row. */
async function clearStaleAvatarsQuietly(env: Env, userId: string): Promise<void> {
  try {
    await clearStaleAvatars(env, userId);
  } catch (err) {
    console.error(JSON.stringify({ event: 'avatar-cleanup-failed', error: String(err).slice(0, 200) }));
  }
}

/**
 * My new profile photo (spec: a 512 px square from the crop screen). The body is read up to `THUMB_MAX_BYTES` and must
 * sniff as JPEG, PNG or WebP. Then, like `storePreviewImage`: the row reserves the bytes under the block level as
 * `uploading`, the bytes go to R2, and one batch makes the row `attached` and `users.avatar_id`. Only after that are
 * the earlier photos deleted. A failed put removes the new row and keeps the old photo.
 */
export async function setAvatar(env: Env, userId: string, req: Request): Promise<AvatarResult> {
  const bytes = await readCapped(req, THUMB_MAX_BYTES);
  if (bytes === 'too_large') return avatarFail(413, 'too_large');
  const mime = bytes.byteLength > 0 ? sniffMime(bytes) : null;
  if (mime === null || !AVATAR_MIMES.has(mime)) return avatarFail(400, 'not_image');

  const id = crypto.randomUUID();
  const key = avatarKey(userId, id);
  const res = await env.DB.prepare(
    `INSERT INTO attachments (id, room_id, uploader_id, purpose, kind, r2_key, mime, size, status, created_at)
     SELECT ?1, NULL, ?2, 'avatar', 'image', ?3, ?4, ?5, 'uploading', ?6
      WHERE (${USED_SQL}) + ?5 <= ?7`,
  )
    .bind(id, userId, key, mime, bytes.byteLength, Date.now(), storageLimits(env).blockBytes)
    .run();
  if (res.meta.changes === 0) return avatarFail(507, 'storage_full');

  try {
    await env.FILES.put(key, bytes, { httpMetadata: { contentType: mime } });
  } catch (err) {
    console.error(JSON.stringify({ event: 'avatar-put-failed', error: String(err).slice(0, 200) }));
    await deleteAttachments(env, [id]).catch(() => undefined);
    return avatarFail(500, 'upload_failed');
  }

  // One transaction: the row is attached only while it is live and I still exist, and it becomes my photo only if it was.
  const [attached] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE attachments SET status = 'attached'
        WHERE id = ?1 AND status = 'uploading' AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM users WHERE id = ?2)`,
    ).bind(id, userId),
    env.DB.prepare(
      `UPDATE users SET avatar_id = ?1
        WHERE id = ?2 AND EXISTS (SELECT 1 FROM attachments WHERE id = ?1 AND status = 'attached' AND deleted_at IS NULL)`,
    ).bind(id, userId),
  ]);
  if (!attached || attached.meta.changes === 0) {
    // The account was deleted meanwhile: its file purge may have run before our put, so remove what we wrote too.
    await deleteAttachments(env, [id]).catch(() => undefined);
    await env.FILES.delete(key).catch(() => undefined);
    return avatarFail(500, 'upload_failed');
  }

  // The photo is set: a failed clean-up does not fail the request.
  await clearStaleAvatarsQuietly(env, userId);
  await growthSideEffects(env);
  return { ok: true, avatarId: id };
}

/**
 * No profile photo: `users.avatar_id` is cleared, then every stale photo row deleted. True when I had a photo. Once the
 * NULL is stored the photo is gone from my profile, so a failed clean-up does not fail the request.
 */
export async function removeAvatar(env: Env, userId: string): Promise<boolean> {
  const res = await env.DB.prepare('UPDATE users SET avatar_id = NULL WHERE id = ? AND avatar_id IS NOT NULL').bind(userId).run();
  // A PUT that commits after the line above keeps its photo: it is `users.avatar_id` again, so not stale.
  await clearStaleAvatarsQuietly(env, userId);
  return res.meta.changes > 0;
}

// ---- deleting ------------------------------------------------------------------------------------

interface DeletedKeys extends Record<string, unknown> {
  r2_key: string;
  thumb_key: string | null;
}

/** One `delete(keys[])` per 1000 keys: R2 calls count as subrequests. A failing chunk is logged, the rest still go. */
async function purgeR2(env: Env, rows: DeletedKeys[]): Promise<void> {
  if (!rows.length) return;
  // Clones are created only from live rows. Once the last reference is gone no new one can appear.
  const unique = new Map(rows.map(row => [row.r2_key, row]));
  const { results } = await env.DB.prepare(
    'SELECT DISTINCT r2_key FROM attachments WHERE deleted_at IS NULL AND r2_key IN (SELECT value FROM json_each(?))',
  ).bind(JSON.stringify([...unique.keys()])).all<{ r2_key: string }>();
  for (const row of results) unique.delete(row.r2_key);
  const keys = [...unique.values()].flatMap(r => r.thumb_key ? [r.r2_key, r.thumb_key] : [r.r2_key]);
  for (let i = 0; i < keys.length; i += R2_DELETE_CHUNK) {
    try {
      await env.FILES.delete(keys.slice(i, i + R2_DELETE_CHUNK));
    } catch (err) {
      console.error(JSON.stringify({ event: 'r2-delete-failed', keys: keys.slice(i, i + R2_DELETE_CHUNK).length, error: String(err) }));
    }
  }
}

/** Marks the rows deleted (so they stop counting and stop being served), then removes the R2 objects and re-checks the warning. */
export async function deleteAttachments(env: Env, ids: string[], onlyUnattached = false): Promise<void> {
  if (ids.length === 0) return;
  const now = Date.now();
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) chunks.push(ids.slice(i, i + ID_CHUNK));
  const results = await env.DB.batch(
    chunks.map((ch) =>
      env.DB.prepare(
        `UPDATE attachments SET deleted_at = ? WHERE deleted_at IS NULL${onlyUnattached ? " AND status IN ('uploading', 'ready')" : ''} AND id IN (${ch.map(() => '?').join(',')}) RETURNING r2_key, thumb_key`,
      ).bind(now, ...ch),
    ),
  );
  await purgeR2(env, results.flatMap((r) => (r.results ?? []) as DeletedKeys[]));
  await rearmIfBelow(env);
}

/**
 * Every preview picture stored for a message (unsend): rows marked deleted, R2 objects removed. By message, not
 * by the id `link_preview` names, so a picture a restart mid-preview left unreferenced goes too. The room is part
 * of the key: message ids are only unique within a room.
 */
export async function deletePreviewImages(env: Env, roomId: string, messageId: string): Promise<void> {
  const { results } = await env.DB.prepare(
    `UPDATE attachments SET deleted_at = ?
      WHERE purpose = 'preview' AND room_id = ? AND message_id = ? AND deleted_at IS NULL RETURNING r2_key, thumb_key`,
  )
    .bind(Date.now(), roomId, messageId)
    .all<DeletedKeys>();
  if (results.length === 0) return;
  await purgeR2(env, results);
  await rearmIfBelow(env);
}

/** Every file a user uploaded (admin deleting the account). Returns how many rows were removed. */
export async function deleteUserFiles(env: Env, userId: string): Promise<number> {
  const { results } = await env.DB.prepare(
    'UPDATE attachments SET deleted_at = ? WHERE uploader_id = ? AND deleted_at IS NULL RETURNING r2_key, thumb_key',
  )
    .bind(Date.now(), userId)
    .all<DeletedKeys>();
  await purgeR2(env, results);
  await rearmIfBelow(env);
  return results.length;
}

/** Cron: uploads that never became part of a message within the TTL, at most 500 a run. Returns how many. */
export async function deleteOrphanUploads(env: Env, now: number): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT id FROM attachments WHERE status IN ('uploading', 'ready') AND deleted_at IS NULL AND created_at < ?
      ORDER BY created_at LIMIT ?`,
  )
    .bind(now - ORPHAN_UPLOAD_TTL_MS, ORPHANS_PER_RUN)
    .all<{ id: string }>();
  await deleteAttachments(env, results.map((r) => r.id), true); // a row attached since the SELECT is left alone
  return results.length;
}
