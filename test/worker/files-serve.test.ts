import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { befriend, clearR2, getRaw, JPEG, JUNK, PNG, upload, type U } from './files-helpers';
import { openSocket, signup } from './helpers';
import { sendMsg } from './files-helpers';

beforeEach(clearR2);

const bytes = new Uint8Array(1000).map((_, i) => i % 251);
bytes.set(PNG(0), 0);

async function setup(): Promise<{ a: U; b: U; roomId: string; id: string }> {
  const a = await signup('Alice');
  const b = await signup('Bob');
  const roomId = await befriend(a, b);
  const id = await upload(a, roomId, bytes, { name: 'pic.png' });
  const sa = await openSocket(a.cookie);
  expect((await sendMsg(sa, roomId, { attachmentIds: [id] })).reply.t).toBe('ack');
  return { a, b, roomId, id };
}

describe('serving files', () => {
  it('non-member gets 404 (same as missing), member gets 200', async () => {
    const { a, b, id } = await setup();
    const c = await signup('Carol');
    const missing = await getRaw(`/api/files/${crypto.randomUUID()}`, b.cookie);
    const outsider = await getRaw(`/api/files/${id}`, c.cookie);
    expect(outsider.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await outsider.text()).toBe(await missing.text());
    expect(outsider.headers.get('content-type')).toBe(missing.headers.get('content-type'));
    expect((await getRaw(`/api/files/${id}`, b.cookie)).status).toBe(200);
    expect((await getRaw(`/api/files/${id}`, a.cookie)).status).toBe(200);
    expect((await getRaw(`/api/files/${id}`)).status).toBe(401);
    // no thumb was uploaded
    expect((await getRaw(`/api/files/${id}/thumb`, b.cookie)).status).toBe(404);
  });

  it('a member who has left the room (D1) gets 404', async () => {
    const { b, roomId, id } = await setup();
    await env.DB.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').bind(roomId, b.user.id).run();
    expect((await getRaw(`/api/files/${id}`, b.cookie)).status).toBe(404);
  });

  it('a ready (not yet attached) file is readable by its uploader only', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const roomId = await befriend(a, b);
    const id = await upload(a, roomId, JPEG(), {}, JPEG(10));
    expect((await getRaw(`/api/files/${id}`, a.cookie)).status).toBe(200);
    expect((await getRaw(`/api/files/${id}/thumb`, a.cookie)).status).toBe(200);
    expect((await getRaw(`/api/files/${id}`, b.cookie)).status).toBe(404);
    expect((await getRaw(`/api/files/${id}/thumb`, b.cookie)).status).toBe(404);
  });

  it('an upload that is still uploading is not readable, not even by its uploader', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const roomId = await befriend(a, b);
    const res = await (await import('./files-helpers')).createAtt(a.cookie, roomId, { size: 10 });
    const { id } = (await res.json()) as { id: string };
    expect((await getRaw(`/api/files/${id}`, a.cookie)).status).toBe(404);
  });

  it('Range: bytes=0-99 → 206 with Content-Range and 100 bytes', async () => {
    const { b, id } = await setup();
    const res = await getRaw(`/api/files/${id}`, b.cookie, { Range: 'bytes=0-99' });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 0-99/1000');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('content-length')).toBe('100');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes.slice(0, 100));
  });

  it('open-ended, suffix and clamped ranges', async () => {
    const { b, id } = await setup();
    const open = await getRaw(`/api/files/${id}`, b.cookie, { Range: 'bytes=900-' });
    expect(open.status).toBe(206);
    expect(open.headers.get('content-range')).toBe('bytes 900-999/1000');
    expect(new Uint8Array(await open.arrayBuffer())).toEqual(bytes.slice(900));
    const suffix = await getRaw(`/api/files/${id}`, b.cookie, { Range: 'bytes=-50' });
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get('content-range')).toBe('bytes 950-999/1000');
    expect(new Uint8Array(await suffix.arrayBuffer())).toEqual(bytes.slice(950));
    const clamped = await getRaw(`/api/files/${id}`, b.cookie, { Range: 'bytes=990-5000' });
    expect(clamped.headers.get('content-range')).toBe('bytes 990-999/1000');
    const big = await getRaw(`/api/files/${id}`, b.cookie, { Range: 'bytes=-5000' });
    expect(big.status).toBe(206);
    expect(big.headers.get('content-range')).toBe('bytes 0-999/1000');
  });

  it('unsatisfiable range → 416 with Content-Range: bytes */size; multi-range → full 200', async () => {
    const { b, id } = await setup();
    for (const range of ['bytes=1000-', 'bytes=5000-6000', 'bytes=-0']) {
      const res = await getRaw(`/api/files/${id}`, b.cookie, { Range: range });
      expect(res.status, range).toBe(416);
      expect(res.headers.get('content-range'), range).toBe('bytes */1000');
    }
    const multi = await getRaw(`/api/files/${id}`, b.cookie, { Range: 'bytes=0-9,20-29' });
    expect(multi.status).toBe(200);
    expect((await multi.arrayBuffer()).byteLength).toBe(1000);
    const junk = await getRaw(`/api/files/${id}`, b.cookie, { Range: 'lines=1-2' });
    expect(junk.status).toBe(200);
  });

  it('headers: nosniff, CSP sandbox, private immutable cache; non-media → Content-Disposition attachment', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const roomId = await befriend(a, b);
    const sa = await openSocket(a.cookie);
    const img = await upload(a, roomId, bytes, { name: 'pic.png' });
    const doc = await upload(a, roomId, JUNK(), { kind: 'file', mime: 'application/pdf', name: 'รายงาน (1) \'x\'.pdf' });
    expect((await sendMsg(sa, roomId, { attachmentIds: [img, doc] })).reply.t).toBe('ack');

    const i = await getRaw(`/api/files/${img}`, b.cookie);
    expect(i.headers.get('x-content-type-options')).toBe('nosniff');
    expect(i.headers.get('content-security-policy')).toBe('sandbox');
    expect(i.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(i.headers.get('accept-ranges')).toBe('bytes');
    expect(i.headers.get('content-type')).toBe('image/png');
    expect(i.headers.get('content-disposition')).toBeNull();

    const d = await getRaw(`/api/files/${doc}`, b.cookie);
    expect(d.headers.get('content-type')).toBe('application/octet-stream');
    expect(d.headers.get('x-content-type-options')).toBe('nosniff');
    expect(d.headers.get('content-disposition')).toBe(
      `attachment; filename*=UTF-8''${encodeURIComponent('รายงาน (1) ').replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}%27x%27.pdf`,
    );
  });

  it('a file without a name falls back to a plain name', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const roomId = await befriend(a, b);
    const sa = await openSocket(a.cookie);
    const doc = await upload(a, roomId, JUNK(), { kind: 'file', mime: 'application/zip' });
    await sendMsg(sa, roomId, { attachmentIds: [doc] });
    const d = await getRaw(`/api/files/${doc}`, b.cookie);
    expect(d.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''file");
  });
});
