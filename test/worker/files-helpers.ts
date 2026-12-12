import { env, SELF } from 'cloudflare:test';
import type { Attachment } from '../../src/shared/files';
import type { ClientMsg, ServerMsg } from '../../src/shared/protocol';
import { ORIGIN, post, type TestSocket } from './helpers';

export interface U {
  cookie: string;
  user: { id: string; username: string };
}

export const PNG = (extra = 24): Uint8Array =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: extra }, (_, i) => i)]);
export const JPEG = (extra = 24): Uint8Array =>
  new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: extra }, (_, i) => i)]);
export const MP4 = (extra = 24): Uint8Array =>
  new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, ...Array.from({ length: extra }, (_, i) => i)]);
export const JUNK = (n = 40): Uint8Array => new Uint8Array(Array.from({ length: n }, (_, i) => (i * 7 + 1) % 200));

export async function befriend(a: U, b: U): Promise<string> {
  await post('/api/friends/requests', { username: b.user.username }, a.cookie);
  await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
  const row = await env.DB.prepare(
    'SELECT room_id FROM room_members WHERE user_id = ? AND room_id IN (SELECT room_id FROM room_members WHERE user_id = ?)',
  )
    .bind(a.user.id, b.user.id)
    .first<{ room_id: string }>();
  return row!.room_id;
}

export interface CreateBody {
  kind?: 'image' | 'video' | 'file';
  mime?: string;
  size: number;
  name?: string;
  width?: number;
  height?: number;
  durationMs?: number;
  placeholder?: string;
  hasThumb?: boolean;
}

export const createAtt = (cookie: string, roomId: string, b: CreateBody): Promise<Response> =>
  post(`/api/rooms/${roomId}/attachments`, { kind: 'image', mime: 'image/png', hasThumb: false, ...b }, cookie);

export const put = (
  path: string,
  cookie: string,
  body: BodyInit | Uint8Array | null,
  headers: Record<string, string> = {},
): Promise<Response> => SELF.fetch(`${ORIGIN}${path}`, { method: 'PUT', headers: { Origin: ORIGIN, Cookie: cookie, ...headers }, body: body as BodyInit | null });

export const putBlob = (cookie: string, id: string, bytes: Uint8Array, headers: Record<string, string> = {}) =>
  put(`/api/attachments/${id}/blob`, cookie, bytes, headers);
export const putThumb = (cookie: string, id: string, bytes: Uint8Array, headers: Record<string, string> = {}) =>
  put(`/api/attachments/${id}/thumb`, cookie, bytes, { 'Content-Type': 'image/jpeg', ...headers });

/** create + PUT blob (+ thumb when given); returns the attachment id. */
export async function upload(
  u: U,
  roomId: string,
  bytes: Uint8Array,
  over: Partial<CreateBody> = {},
  thumb?: Uint8Array,
): Promise<string> {
  const res = await createAtt(u.cookie, roomId, { size: bytes.length, hasThumb: thumb !== undefined, ...over });
  if (res.status !== 201) throw new Error(`create failed: ${res.status}`);
  const { id } = (await res.json()) as { id: string };
  const b = await putBlob(u.cookie, id, bytes);
  if (b.status !== 204) throw new Error(`blob failed: ${b.status}`);
  if (thumb) {
    const t = await putThumb(u.cookie, id, thumb);
    if (t.status !== 204) throw new Error(`thumb failed: ${t.status}`);
  }
  return id;
}

export async function sendMsg(
  s: TestSocket,
  roomId: string,
  p: { id?: string; text?: string; attachmentIds?: string[] },
): Promise<{ id: string; reply: ServerMsg }> {
  const id = p.id ?? crypto.randomUUID();
  const msg: ClientMsg = { t: 'send', roomId, id, text: p.text ?? '', ...(p.attachmentIds ? { attachmentIds: p.attachmentIds } : {}) };
  s.ws.send(JSON.stringify(msg));
  for (;;) {
    const m = await s.next();
    if (m.t === 'ack' || m.t === 'nack') return { id, reply: m };
  }
}

/** Next `events` frame (skips activity pings and the like). */
export async function nextEvents(s: TestSocket): Promise<Extract<ServerMsg, { t: 'events' }>> {
  for (let i = 0; i < 20; i++) {
    const m = await s.next();
    if (m.t === 'events') return m;
  }
  throw new Error('no events frame');
}

export const getRaw = (path: string, cookie?: string, headers: Record<string, string> = {}): Promise<Response> =>
  SELF.fetch(`${ORIGIN}${path}`, { headers: { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}), ...headers } });

export async function clearR2(): Promise<void> {
  for (;;) {
    const l = await env.FILES.list({ limit: 500 });
    if (l.objects.length === 0) return;
    await env.FILES.delete(l.objects.map((o) => o.key));
  }
}

export const attRow = (id: string) =>
  env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(id).first<Record<string, unknown>>();

/** A size filler row: counts toward storage without any R2 object. */
export async function fillStorage(bytes: number): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO attachments (id, room_id, uploader_id, purpose, kind, r2_key, mime, size, status, created_at)
     VALUES (?, 'filler', 'filler', 'message', 'file', ?, 'application/octet-stream', ?, 'attached', ?)`,
  )
    .bind(id, `m/filler/${id}`, bytes, Date.now())
    .run();
  return id;
}

export type { Attachment };
