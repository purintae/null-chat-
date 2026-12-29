import { createExecutionContext, env, runInDurableObject, waitOnExecutionContext } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isInlineMime, sniffMime, type Attachment } from '../../src/shared/files';
import { FILE_MAX_BYTES, ATTACHMENTS_PER_MESSAGE, ORPHAN_UPLOAD_TTL_MS } from '../../src/shared/limits';
import type { Message, ServerMsg } from '../../src/shared/protocol';
import type { UserHub } from '../../src/worker/do/userhub';
import type { Env } from '../../src/worker/env';
import { runDailyCleanup } from '../../src/worker/cron';
import worker from '../../src/worker/index';
import { deleteAttachments, storageUsed } from '../../src/worker/files/service';
import { messagePush } from '../../src/worker/push/payload';
import {
  attRow, befriend, clearR2, createAtt, fillStorage, getRaw, JPEG, JUNK, MP4, nextEvents, PNG, put, putBlob,
  putThumb, sendMsg, upload, type U,
} from './files-helpers';
import { del, get, ORIGIN, openSocket, post, signup, type TestSocket } from './helpers';

beforeEach(clearR2);

async function pair(): Promise<{ a: U; b: U; roomId: string }> {
  const a = await signup('Alice');
  const b = await signup('Bob');
  return { a, b, roomId: await befriend(a, b) };
}
const makeAdmin = (id: string) => env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(id).run();
const r2Keys = async () => (await env.FILES.list()).objects.map((o) => o.key);

describe('sniffMime / isInlineMime', () => {
  it('knows jpeg, png, gif, webp, mp4, m4v and quicktime; unknown is null', () => {
    expect(sniffMime(JPEG())).toBe('image/jpeg');
    expect(sniffMime(PNG())).toBe('image/png');
    expect(sniffMime(new TextEncoder().encode('GIF89a......'))).toBe('image/gif');
    expect(sniffMime(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffMime(MP4())).toBe('video/mp4');
    expect(sniffMime(new Uint8Array([0, 0, 0, 20, ...new TextEncoder().encode('ftypM4V ')]))).toBe('video/x-m4v');
    expect(sniffMime(new Uint8Array([0, 0, 0, 20, ...new TextEncoder().encode('ftypqt  ')]))).toBe('video/quicktime');
    expect(sniffMime(JUNK())).toBeNull();
    expect(sniffMime(new Uint8Array())).toBeNull();
  });
  it('only safe media types are inline; svg and html are not', () => {
    expect(isInlineMime('image/png')).toBe(true);
    expect(isInlineMime('video/mp4')).toBe(true);
    expect(isInlineMime('image/svg+xml')).toBe(false);
    expect(isInlineMime('text/html')).toBe(false);
    expect(isInlineMime('application/octet-stream')).toBe(false);
  });
});

/** The ack or nack of the next send, skipping events and other frames. */
async function replyOf(s: TestSocket): Promise<ServerMsg> {
  for (;;) {
    const m = await s.next();
    if (m.t === 'ack' || m.t === 'nack') return m;
  }
}

const PH = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

describe('upload and send', () => {
  it('upload flow: create → PUT blob → PUT thumb → send with attachmentIds → peer gets message.attachments', async () => {
    const { a, b, roomId } = await pair();
    const sa = await openSocket(a.cookie);
    const sb = await openSocket(b.cookie);
    const bytes = PNG(100);
    const id = await upload(a, roomId, bytes, { name: 'pic.png', width: 640, height: 480, placeholder: PH, durationMs: undefined }, JPEG(30));

    const { id: msgId, reply } = await sendMsg(sa, roomId, { attachmentIds: [id] });
    expect(reply.t).toBe('ack');
    const ev = (await nextEvents(sb)).events[0]!;
    expect(ev.kind).toBe('message.created');
    const m = (ev as { message: Message }).message;
    expect(m.id).toBe(msgId);
    expect(m.type).toBe('attachment');
    expect(m.attachmentIds).toEqual([id]);
    expect(m.attachments).toEqual([
      {
        id, kind: 'image', mime: 'image/png', size: bytes.length, name: 'pic.png', width: 640, height: 480,
        durationMs: null, placeholder: PH, hasThumb: true,
      } satisfies Attachment,
    ]);
    expect(await attRow(id)).toMatchObject({ status: 'attached', message_id: msgId });
    // history carries them too, and the peer can read the bytes
    const hist = (await (await get(`/api/rooms/${roomId}/messages`, b.cookie)).json()) as { messages?: Message[] } | Message[];
    const list = Array.isArray(hist) ? hist : (hist.messages ?? []);
    expect(list.find((x) => x.id === msgId)?.attachments).toHaveLength(1);
    const file = await getRaw(`/api/files/${id}`, b.cookie);
    expect(file.status).toBe(200);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
    const thumb = await getRaw(`/api/files/${id}/thumb`, b.cookie);
    expect(thumb.status).toBe(200);
    expect(thumb.headers.get('content-type')).toBe('image/jpeg');
  });

  it('size comes from R2 and mime from the bytes: a PNG declared as image/jpeg is stored as image/png', async () => {
    const { a, roomId } = await pair();
    const id = await upload(a, roomId, PNG(), { mime: 'image/jpeg', kind: 'image' });
    expect(await attRow(id)).toMatchObject({ mime: 'image/png', kind: 'image', size: PNG().length, status: 'ready' });
    const head = await env.FILES.head(`m/${roomId}/${id}`);
    expect(head?.size).toBe(PNG().length);
  });

  it('unknown bytes declared as image/jpeg are stored as application/octet-stream (download only)', async () => {
    const { a, roomId } = await pair();
    const id = await upload(a, roomId, JUNK(), { mime: 'image/jpeg', kind: 'image', name: 'x.jpg' });
    expect(await attRow(id)).toMatchObject({ mime: 'application/octet-stream', kind: 'file' });
    const res = await getRaw(`/api/files/${id}`, a.cookie);
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename\*=UTF-8''x\.jpg$/);
  });

  it('kind follows the sniffed bytes, except a row declared as file stays a file', async () => {
    const { a, roomId } = await pair();
    const vid = await upload(a, roomId, MP4(), { kind: 'image', mime: 'image/jpeg' });
    expect(await attRow(vid)).toMatchObject({ kind: 'video', mime: 'video/mp4' });
    const asFile = await upload(a, roomId, JPEG(), { kind: 'file', mime: 'image/jpeg', name: 'orig.jpg' });
    expect(await attRow(asFile)).toMatchObject({ kind: 'file', mime: 'image/jpeg' });
    const sa = await openSocket(a.cookie);
    const { reply } = await sendMsg(sa, roomId, { attachmentIds: [asFile, vid] });
    expect(reply.t).toBe('ack');
    const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
    const last = (await room.history(a.user.id, {}))!.at(-1)!;
    expect(last.attachments.map((x) => x.kind)).toEqual(['file', 'video']);
  });

  it('blob over FILE_MAX_BYTES → 413 at create; Content-Length mismatch or missing → 413 and nothing stays in R2', async () => {
    const { a, roomId } = await pair();
    expect((await createAtt(a.cookie, roomId, { size: FILE_MAX_BYTES + 1 })).status).toBe(413);
    expect((await createAtt(a.cookie, roomId, { size: 0 })).status).toBe(400);

    const { id } = (await (await createAtt(a.cookie, roomId, { size: 10 })).json()) as { id: string };
    // more bytes than declared
    expect((await putBlob(a.cookie, id, new Uint8Array(11).fill(1))).status).toBe(413);
    // fewer bytes than declared
    expect((await putBlob(a.cookie, id, new Uint8Array(9).fill(1))).status).toBe(413);
    expect(await r2Keys()).toEqual([]);
    // no Content-Length at all (chunked)
    const stream = new ReadableStream({ start: (c) => { c.enqueue(new Uint8Array(10).fill(1)); c.close(); } });
    const chunked = await put(`/api/attachments/${id}/blob`, a.cookie, stream);
    expect(chunked.status).toBe(413);
    expect(await r2Keys()).toEqual([]);
    expect(await attRow(id)).toMatchObject({ status: 'uploading' });
    // the right length still works afterwards
    expect((await putBlob(a.cookie, id, new Uint8Array(10).fill(1))).status).toBe(204);
  });

  it('placeholder must be an inline image data URL, never an external URL', async () => {
    const { a, roomId } = await pair();
    for (const bad of ['https://evil.example/pixel.gif', 'abc', 'data:text/html;base64,AAAA', 'data:image/svg+xml;base64,AAAA', `${PH}"onerror=x`]) {
      const res = await createAtt(a.cookie, roomId, { size: 10, placeholder: bad });
      expect(res.status, bad).toBe(400);
    }
    expect((await createAtt(a.cookie, roomId, { size: 10, placeholder: `data:image/jpeg;base64,${'A'.repeat(3000)}` })).status).toBe(400);
    expect((await createAtt(a.cookie, roomId, { size: 10, placeholder: PH })).status).toBe(201);
  });

  // The 4 "Network connection lost" lines this test prints are the expected miniflare artifact of a body whose
  // length differs from its header (the aborted pipe is reported by the runtime); the request itself is a clean 413.
  it('a lying Content-Length (header says 10, body is 20 / 5) fails and keeps nothing', async () => {
    const { a, roomId } = await pair();
    const { id } = (await (await createAtt(a.cookie, roomId, { size: 10 })).json()) as { id: string };
    // Straight into the worker's fetch handler: over the real HTTP layer the runtime cuts such a request itself.
    for (const actual of [20, 5]) {
      const ctx = createExecutionContext();
      const req = new Request(`${ORIGIN}/api/attachments/${id}/blob`, {
        method: 'PUT',
        headers: { Origin: ORIGIN, Cookie: a.cookie, 'Content-Length': '10' },
        body: new Uint8Array(actual).fill(1),
      });
      const res = await worker.fetch(req as never, env, ctx);
      await waitOnExecutionContext(ctx);
      expect(res.status, `body of ${actual}`).toBe(413);
      expect(await r2Keys()).toEqual([]);
      expect(await attRow(id)).toMatchObject({ status: 'uploading' });
    }
  });

  it('thumb: only for a row created with hasThumb, over THUMB_MAX_BYTES → 413', async () => {
    const { a, roomId } = await pair();
    const id = await upload(a, roomId, PNG(), {});
    expect((await putThumb(a.cookie, id, JPEG())).status).toBe(404);
    const { id: t } = (await (await createAtt(a.cookie, roomId, { size: 30, hasThumb: true })).json()) as { id: string };
    expect((await putThumb(a.cookie, t, new Uint8Array(1_000_001).fill(0xff))).status).toBe(413);
    expect(await r2Keys()).toEqual([`m/${roomId}/${id}`]); // only the first row's blob
    expect((await putThumb(a.cookie, t, JPEG())).status).toBe(204);
    expect(await attRow(t)).toMatchObject({ thumb_size: JPEG().length });
  });

  it('only the uploader can PUT, only to a room they can send in, and only attachments of that room can be sent', async () => {
    const { a, b, roomId } = await pair();
    const c = await signup('Carol');
    const outsider = await createAtt(c.cookie, roomId, { size: 10 });
    expect(outsider.status).toBe(404);

    const { id } = (await (await createAtt(a.cookie, roomId, { size: PNG().length })).json()) as { id: string };
    expect((await putBlob(b.cookie, id, PNG())).status).toBe(404); // a member, but not the uploader
    expect((await putBlob(c.cookie, id, PNG())).status).toBe(404);
    expect((await put(`/api/attachments/${id}/blob`, '', PNG())).status).toBe(401);
    expect((await putBlob(a.cookie, id, PNG())).status).toBe(204);

    // another room of the same user
    const d = await signup('Dan');
    const room2 = await befriend(a, d);
    const sa = await openSocket(a.cookie);
    const wrongRoom = await sendMsg(sa, room2, { attachmentIds: [id] });
    expect(wrongRoom.reply).toMatchObject({ t: 'nack', reason: 'invalid' });
    // someone else's attachment
    const sb = await openSocket(b.cookie);
    const stolen = await sendMsg(sb, roomId, { attachmentIds: [id] });
    expect(stolen.reply).toMatchObject({ t: 'nack', reason: 'invalid' });
    // unknown id, and not-yet-uploaded
    expect((await sendMsg(sa, roomId, { attachmentIds: [crypto.randomUUID()] })).reply).toMatchObject({ t: 'nack', reason: 'invalid' });
    const { id: pending } = (await (await createAtt(a.cookie, roomId, { size: 10 })).json()) as { id: string };
    expect((await sendMsg(sa, roomId, { attachmentIds: [pending] })).reply).toMatchObject({ t: 'nack', reason: 'invalid' });
    // empty text without attachments stays invalid; the real one still works
    expect((await sendMsg(sa, roomId, { text: '' })).reply).toMatchObject({ t: 'nack', reason: 'invalid' });
    expect((await sendMsg(sa, roomId, { attachmentIds: [id] })).reply.t).toBe('ack');
  });

  it('more than 10 attachmentIds, or a duplicate id → nack invalid', async () => {
    const { a, roomId } = await pair();
    const sa = await openSocket(a.cookie);
    const ids = await Promise.all(Array.from({ length: ATTACHMENTS_PER_MESSAGE + 1 }, () => upload(a, roomId, PNG())));
    expect((await sendMsg(sa, roomId, { attachmentIds: ids })).reply).toMatchObject({ t: 'nack', reason: 'invalid' });
    expect((await sendMsg(sa, roomId, { attachmentIds: [ids[0]!, ids[0]!] })).reply).toMatchObject({ t: 'nack', reason: 'invalid' });
    expect((await sendMsg(sa, roomId, { attachmentIds: ids.slice(0, ATTACHMENTS_PER_MESSAGE) })).reply.t).toBe('ack');
  });

  it('keeps the order of attachmentIds, and a retried send with the same message id acks again', async () => {
    const { a, b, roomId } = await pair();
    const sa = await openSocket(a.cookie);
    const sb = await openSocket(b.cookie);
    const ids = [await upload(a, roomId, PNG(10)), await upload(a, roomId, JPEG(10)), await upload(a, roomId, MP4(10))];
    const order = [ids[2]!, ids[0]!, ids[1]!];
    const first = await sendMsg(sa, roomId, { text: 'hi', attachmentIds: order });
    expect(first.reply.t).toBe('ack');
    const m = ((await nextEvents(sb)).events[0] as { message: Message }).message;
    expect(m.attachments.map((x) => x.id)).toEqual(order);
    expect(m.text).toBe('hi');
    const again = await sendMsg(sa, roomId, { id: first.id, text: 'hi', attachmentIds: order });
    expect(again.reply).toEqual(first.reply);
    expect(await attRow(ids[0]!)).toMatchObject({ status: 'attached', message_id: first.id });
    // a different message cannot take attachments that are already attached to another one
    expect((await sendMsg(sa, roomId, { attachmentIds: [ids[0]!] })).reply).toMatchObject({ t: 'nack', reason: 'invalid' });
  });
});

describe('attached before the fan-out (R35)', () => {
  it('right after the ack the peer can read the file and the thumb at once', async () => {
    const { a, b, roomId } = await pair();
    const sa = await openSocket(a.cookie);
    const id = await upload(a, roomId, PNG(50), {}, JPEG(20));
    const sb = await openSocket(b.cookie);
    sa.ws.send(JSON.stringify({ t: 'send', roomId, id: crypto.randomUUID(), text: '', attachmentIds: [id] }));
    // The peer reads the moment its events frame arrives, before the sender's ack.
    expect((await nextEvents(sb)).events[0]!.kind).toBe('message.created');
    expect((await getRaw(`/api/files/${id}`, b.cookie)).status).toBe(200);
    expect((await getRaw(`/api/files/${id}/thumb`, b.cookie)).status).toBe(200);
    for (;;) {
      const m = await sa.next();
      if (m.t === 'ack') break;
      expect(m.t).not.toBe('nack');
    }
  });

  it('a send the room rejects leaves the rows ready with no message_id', async () => {
    const { a, roomId } = await pair();
    const sa = await openSocket(a.cookie);
    const id = await upload(a, roomId, PNG(50));
    await env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId)).setCanSend(a.user.id, false);
    const { reply } = await sendMsg(sa, roomId, { attachmentIds: [id] });
    expect(reply).toMatchObject({ t: 'nack', reason: 'not_allowed' });
    expect(await attRow(id)).toMatchObject({ status: 'ready', message_id: null });
    // and once allowed again the same files can be sent
    await env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId)).setCanSend(a.user.id, true);
    expect((await sendMsg(sa, roomId, { attachmentIds: [id] })).reply.t).toBe('ack');
  });
});

describe('one message per file', () => {
  it('two sends with different message ids and the same files fired together: exactly one acks', async () => {
    const { a, roomId } = await pair();
    const s1 = await openSocket(a.cookie);
    const s2 = await openSocket(a.cookie);
    const id = await upload(a, roomId, PNG(50));
    const m1 = crypto.randomUUID();
    const m2 = crypto.randomUUID();
    s1.ws.send(JSON.stringify({ t: 'send', roomId, id: m1, text: '', attachmentIds: [id] }));
    s2.ws.send(JSON.stringify({ t: 'send', roomId, id: m2, text: '', attachmentIds: [id] }));
    const replies = await Promise.all([replyOf(s1), replyOf(s2)]);
    expect(replies.map((r) => r.t).sort()).toEqual(['ack', 'nack']);
    const winner = replies[0]!.t === 'ack' ? m1 : m2;
    expect(await attRow(id)).toMatchObject({ status: 'attached', message_id: winner });
    const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
    expect((await room.history(a.user.id, {}))!.filter((m) => m.attachmentIds.includes(id))).toHaveLength(1);
  });

  /** Makes every `send` this user's hub forwards to a room throw, as a lost RPC response would. */
  const breakRoomSend = (userId: string) =>
    runInDurableObject(env.USER_HUB.get(env.USER_HUB.idFromName(userId)), (hub: UserHub) => {
      const inst = hub as unknown as { env: Env };
      const real = inst.env;
      inst.env = {
        ...real,
        CHAT_ROOM: {
          idFromName: (n: string) => real.CHAT_ROOM.idFromName(n),
          get: () => ({ send: () => Promise.reject(new Error('rpc lost')) }),
        },
      } as unknown as Env;
      return () => {
        inst.env = real;
      };
    });

  it('a send whose room call throws keeps the files attached (the room may have stored the message)', async () => {
    const { a, roomId } = await pair();
    const sa = await openSocket(a.cookie);
    const id = await upload(a, roomId, PNG(50));
    const first = await sendMsg(sa, roomId, { attachmentIds: [id] });
    expect(first.reply.t).toBe('ack');
    // the ack was lost: the client resends the same message, and this time the room call throws
    await breakRoomSend(a.user.id);
    const again = await sendMsg(sa, roomId, { id: first.id, attachmentIds: [id] });
    expect(again.reply).toMatchObject({ t: 'nack', reason: 'invalid' });
    expect(await attRow(id)).toMatchObject({ status: 'attached', message_id: first.id });
    // a fresh message whose room call throws also leaves its rows attached (no revert on a throw)
    const id2 = await upload(a, roomId, PNG(50));
    const third = await sendMsg(sa, roomId, { attachmentIds: [id2] });
    expect(third.reply).toMatchObject({ t: 'nack', reason: 'invalid' });
    expect(await attRow(id2)).toMatchObject({ status: 'attached', message_id: third.id });
  });

  it('two overlapping attempts of the same message id both end up acked', async () => {
    const { a, roomId } = await pair();
    const s1 = await openSocket(a.cookie);
    const s2 = await openSocket(a.cookie);
    const id = await upload(a, roomId, PNG(50));
    const m = crypto.randomUUID();
    const frame = JSON.stringify({ t: 'send', roomId, id: m, text: '', attachmentIds: [id] });
    s1.ws.send(frame);
    s2.ws.send(frame);
    const replies = await Promise.all([replyOf(s1), replyOf(s2)]);
    expect(replies.map((r) => r.t)).toEqual(['ack', 'ack']);
    expect(await attRow(id)).toMatchObject({ status: 'attached', message_id: m });
  });
});

describe('events stored before files existed', () => {
  it('sync returns attachments: [] for an old message.created event', async () => {
    const { a, roomId } = await pair();
    const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
    await runInDurableObject(room, (_i, state) => {
      const old = {
        cursor: 1, kind: 'message.created',
        message: { id: 'old', roomId, seq: 1, senderId: a.user.id, type: 'text', text: 'hi', entities: [], attachmentIds: [], replyToId: null,
          forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: 1, editedAt: null, deletedAt: null },
      };
      state.storage.sql.exec("INSERT INTO events (cursor, kind, payload) VALUES (1, 'message.created', ?)", JSON.stringify(old));
    });
    const r = await room.eventsSince(a.user.id, 0);
    expect(r.reset).toBe(false);
    const ev = (r as { events: { message: Message }[] }).events[0]!;
    expect(ev.message.attachments).toEqual([]);
  });
});

describe('push wording', () => {
  const att = (kind: Attachment['kind'], name: string | null = null): Attachment => ({
    id: crypto.randomUUID(), kind, mime: 'x/y', size: 1, name, width: null, height: null, durationMs: null, placeholder: null, hasThumb: false,
  });
  const msg = (attachments: Attachment[], text: string | null = null): Message => ({
    id: 'm', roomId: 'r', seq: 1, senderId: 's', type: 'attachment', text, entities: [], attachmentIds: attachments.map((x) => x.id),
    attachments, replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: 1, editedAt: null, deletedAt: null,
  });
  const body = (m: Message) => messagePush('A', m, 1).notification.body;

  it('push body for attachments: "ส่งรูป", "ส่งรูป 3 รูป", "ส่งวิดีโอ", "ส่งไฟล์ report.pdf"', () => {
    expect(body(msg([att('image')]))).toBe('ส่งรูป');
    expect(body(msg([att('image'), att('image'), att('image')]))).toBe('ส่งรูป 3 รูป');
    expect(body(msg([att('video')]))).toBe('ส่งวิดีโอ');
    expect(body(msg([att('file', 'report.pdf')]))).toBe('ส่งไฟล์ report.pdf');
    expect(body(msg([att('image'), att('file', 'a.zip'), att('file', 'b.zip')]))).toBe('ส่งไฟล์ a.zip');
    expect(body(msg([att('image'), att('video'), att('image')]))).toBe('ส่งรูปและวิดีโอ 3 รายการ');
    expect(body(msg([att('file')]))).toBe('ส่งไฟล์');
  });
  it('a caption follows the phrase and the whole body is cut at 120', () => {
    expect(body(msg([att('image')], 'ดูนี่'))).toBe('ส่งรูป: ดูนี่');
    expect(Array.from(body(msg([att('image')], 'ก'.repeat(300)))).length).toBe(120);
  });
});

describe('storage caps', () => {
  it('crossing STORAGE_WARN_BYTES adds one admin.storage activity per admin, once; falling below re-arms it', async () => {
    const { a, roomId } = await pair();
    const admin1 = await signup('Admina');
    const admin2 = await signup('Adminb');
    await makeAdmin(admin1.user.id);
    await makeAdmin(admin2.user.id);
    const filler = await fillStorage(199_999_000);
    const items = async (u: U) =>
      ((await (await get('/api/activity', u.cookie)).json()) as { items: { kind: string }[] }).items.filter((i) => i.kind === 'admin.storage');

    expect((await createAtt(a.cookie, roomId, { size: 500 })).status).toBe(201); // 199_999_500: below
    expect(await items(admin1)).toHaveLength(0);
    expect((await createAtt(a.cookie, roomId, { size: 1_000 })).status).toBe(201); // crosses 200_000_000
    expect(await items(admin1)).toHaveLength(1);
    expect(await items(admin2)).toHaveLength(1);
    expect(await env.DB.prepare("SELECT value FROM app_state WHERE key = 'storage_warned'").first()).not.toBeNull();
    expect((await createAtt(a.cookie, roomId, { size: 1_000 })).status).toBe(201); // already warned
    expect(await items(admin1)).toHaveLength(1);

    await deleteAttachments(env, [filler]);
    expect(await env.DB.prepare("SELECT value FROM app_state WHERE key = 'storage_warned'").first()).toBeNull();
    const filler2 = await fillStorage(199_999_000);
    expect((await createAtt(a.cookie, roomId, { size: 1_000 })).status).toBe(201);
    expect(await items(admin1)).toHaveLength(2);
    void filler2;
  });

  it('at STORAGE_BLOCK_BYTES a new upload gets 507 storage_full but text still sends', async () => {
    const { a, roomId } = await pair();
    await fillStorage(299_999_000);
    const full = await createAtt(a.cookie, roomId, { size: 2_000 });
    expect(full.status).toBe(507);
    expect(await full.json()).toEqual({ error: 'storage_full' });
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM attachments WHERE uploader_id = ?").bind(a.user.id).first()).toEqual({ n: 0 });
    expect((await createAtt(a.cookie, roomId, { size: 1_000 })).status).toBe(201); // exactly at the block still fits
    const sa = await openSocket(a.cookie);
    expect((await sendMsg(sa, roomId, { text: 'still works' })).reply.t).toBe('ack');
  });

  it('the thumb counts once uploaded and is refused when it would pass the block', async () => {
    const { a, roomId } = await pair();
    const mk = async () =>
      ((await (await createAtt(a.cookie, roomId, { size: 100, hasThumb: true })).json()) as { id: string }).id;
    const first = await mk();
    const before = await storageUsed(env);
    expect((await putThumb(a.cookie, first, JPEG(50))).status).toBe(204);
    expect(await storageUsed(env)).toBe(before + JPEG(50).length);
    const second = await mk();
    await fillStorage(300_000_000 - (await storageUsed(env)) - 10); // 10 bytes of room left
    expect((await putThumb(a.cookie, second, JPEG(50))).status).toBe(507);
    expect(await attRow(second)).toMatchObject({ thumb_size: 0 });
    expect(await r2Keys()).toEqual([`m/${roomId}/${first}.t`]);
  });

  it('GET /api/admin/storage is admin only and returns the three numbers', async () => {
    const admin = await signup('Admin');
    await makeAdmin(admin.user.id);
    const u = await signup('Plain');
    await fillStorage(1234);
    expect((await get('/api/admin/storage', u.cookie)).status).toBe(403);
    expect((await get('/api/admin/storage')).status).toBe(401);
    const res = await get('/api/admin/storage', admin.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ usedBytes: 1234, warnBytes: 200_000_000, blockBytes: 300_000_000 });
  });
});

describe('deleting files', () => {
  it('unsend deletes the R2 objects, lowers storageUsed and /api/files/:id becomes 404', async () => {
    const { a, b, roomId } = await pair();
    const sa = await openSocket(a.cookie);
    const sb = await openSocket(b.cookie);
    const id = await upload(a, roomId, PNG(100), {}, JPEG(30));
    const { id: msgId } = await sendMsg(sa, roomId, { attachmentIds: [id] });
    await nextEvents(sb);
    expect(await storageUsed(env)).toBe(PNG(100).length + JPEG(30).length);
    expect((await getRaw(`/api/files/${id}`, b.cookie)).status).toBe(200);

    sa.ws.send(JSON.stringify({ t: 'unsend', roomId, id: msgId }));
    await vi.waitFor(async () => expect(await r2Keys()).toEqual([]), { timeout: 3000 });
    expect(await storageUsed(env)).toBe(0);
    expect((await getRaw(`/api/files/${id}`, b.cookie)).status).toBe(404);
    expect((await getRaw(`/api/files/${id}/thumb`, b.cookie)).status).toBe(404);
    expect(await attRow(id)).toMatchObject({ deleted_at: expect.any(Number) });
    // the stored events no longer carry the attachments
    const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
    const ev = await room.eventsSince(a.user.id, 0);
    expect(JSON.stringify(ev)).not.toContain(id);
    const hist = (await room.history(a.user.id, {}))!;
    expect(hist.find((m) => m.id === msgId)).toMatchObject({ attachments: [], attachmentIds: [] });
  });

  it("admin delete account deletes that user's files from R2", async () => {
    const { a, b, roomId } = await pair();
    const admin = await signup('Admin');
    await makeAdmin(admin.user.id);
    await upload(a, roomId, PNG(), {}, JPEG());
    await upload(a, roomId, JPEG());
    const keep = await upload(b, roomId, PNG());
    expect((await r2Keys()).length).toBe(4);
    expect((await del(`/api/admin/users/${a.user.id}`, admin.cookie)).status).toBe(204);
    expect(await r2Keys()).toEqual([`m/${roomId}/${keep}`]);
    expect(await storageUsed(env)).toBe(PNG().length);
  });

  it('cron deletes uploads not attached after 24 h', async () => {
    const { a, roomId } = await pair();
    const old = await upload(a, roomId, PNG());
    const oldPending = (await (await createAtt(a.cookie, roomId, { size: 10 })).json()) as { id: string };
    const fresh = await upload(a, roomId, PNG());
    const attached = await upload(a, roomId, PNG());
    const sa = await openSocket(a.cookie);
    await sendMsg(sa, roomId, { attachmentIds: [attached] });
    const past = Date.now() - ORPHAN_UPLOAD_TTL_MS - 60_000;
    await env.DB.prepare('UPDATE attachments SET created_at = ? WHERE id IN (?, ?, ?)').bind(past, old, oldPending.id, attached).run();

    const report = await runDailyCleanup(env, Date.now());
    expect(report.orphanUploads).toBe(2);
    expect(await r2Keys()).toEqual([`m/${roomId}/${attached}`, `m/${roomId}/${fresh}`].sort());
    expect(await attRow(old)).toMatchObject({ deleted_at: expect.any(Number) });
    expect((await attRow(fresh))?.deleted_at).toBeNull();
    expect((await attRow(attached))?.deleted_at).toBeNull();
    expect((await runDailyCleanup(env, Date.now())).orphanUploads).toBe(0);
  });
});
