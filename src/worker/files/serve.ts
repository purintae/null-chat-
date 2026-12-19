import type { Context } from 'hono';
import { isInlineMime } from '../../shared/files';
import type { AppEnv } from '../env';
import { blobKey, type AttachmentRow } from './service';

type Range = { offset: number; length: number } | 'unsatisfiable' | null;

/**
 * One byte range of `size` bytes. Null (serve everything) when there is no Range header, it is not
 * `bytes=`, it asks for several ranges, or it is malformed (the spec allows ignoring those).
 */
export function parseRange(header: string | undefined, size: number): Range {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, a = '', b = ''] = m;
  if (a === '' && b === '') return null;
  if (a === '') {
    const n = Number(b); // the last n bytes
    if (n === 0 || size === 0) return 'unsatisfiable';
    const length = Math.min(n, size);
    return { offset: size - length, length };
  }
  const start = Number(a);
  if (start >= size) return 'unsatisfiable';
  if (b === '') return { offset: start, length: size - start };
  const end = Number(b);
  if (end < start) return null;
  return { offset: start, length: Math.min(end, size - 1) - start + 1 };
}

/** `filename*=UTF-8''…` with everything outside RFC 8187's attr-char escaped. */
const contentDisposition = (name: string | null): string =>
  `attachment; filename*=UTF-8''${encodeURIComponent(name && name !== '' ? name : 'file').replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

const notFound = (c: Context<AppEnv>) => c.json({ error: 'not_found' }, 404);

/**
 * `GET /api/files/:id` and `/thumb`. A missing id, a deleted file and a file the caller may not see all
 * answer the same 404. Readable by a current member of the room once the file is attached to a message,
 * and by its uploader while it is still only `ready`. A profile photo (purpose `avatar`) is readable by any
 * signed-in user once `attached` (its id is a random uuid, only handed to people related to its owner) and has
 * no thumb. Streams from R2; nothing is buffered.
 */
export async function serveAttachment(c: Context<AppEnv>, thumb: boolean): Promise<Response> {
  const me = c.get('user').id;
  const row = await c.env.DB.prepare(
    `SELECT a.*, EXISTS (SELECT 1 FROM room_members m WHERE m.room_id = a.room_id AND m.user_id = ?1) AS is_member
       FROM attachments a WHERE a.id = ?2`,
  )
    .bind(me, c.req.param('id'))
    .first<AttachmentRow & { is_member: number }>();
  if (!row || row.deleted_at !== null) return notFound(c);
  const allowed =
    row.purpose === 'avatar'
      ? row.status === 'attached' && !thumb
      : (row.status === 'attached' && row.is_member === 1) || (row.status === 'ready' && row.uploader_id === me);
  if (!allowed) return notFound(c);

  const key = thumb ? row.thumb_key : row.r2_key;
  const size = thumb ? row.thumb_size : row.size;
  if (!key || size <= 0) return notFound(c);

  const range = parseRange(c.req.header('Range'), size);
  const headers = new Headers({
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'sandbox',
    // A shared object can be revoked by an uploader outside this room.
    'Cache-Control': row.room_id && row.r2_key !== blobKey(row.room_id, row.id) ? 'private, no-store' : 'private, max-age=31536000, immutable',
    'Accept-Ranges': 'bytes',
  });
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }

  const obj = await c.env.FILES.get(key, range ? { range } : undefined);
  if (!obj) return notFound(c);

  const mime = thumb ? (obj.httpMetadata?.contentType ?? 'image/jpeg') : row.mime;
  headers.set('Content-Type', mime);
  if (!thumb && !isInlineMime(mime)) headers.set('Content-Disposition', contentDisposition(row.name));
  if (range) {
    headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${size}`);
    headers.set('Content-Length', String(range.length));
    return new Response(obj.body, { status: 206, headers });
  }
  headers.set('Content-Length', String(size));
  return new Response(obj.body, { status: 200, headers });
}
