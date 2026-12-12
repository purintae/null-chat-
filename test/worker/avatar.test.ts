import { env, SELF } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivityPage } from '../../src/shared/activity';
import { THUMB_MAX_BYTES } from '../../src/shared/limits';
import type { RoomSummary } from '../../src/shared/protocol';
import type { Me, Peer } from '../../src/shared/types';
import type { Env } from '../../src/worker/env';
import { removeAvatar, setAvatar, storageUsed } from '../../src/worker/files/service';
import { befriend, clearR2, fillStorage, getRaw, JPEG, JUNK, MP4, PNG, put, type U } from './files-helpers';
import { del, get, ORIGIN, openSocket, post, signup, type TestSocket } from './helpers';

beforeEach(clearR2);

const putAvatar = (u: U, body: BodyInit | Uint8Array | null, headers: Record<string, string> = {}) =>
  put('/api/me/avatar', u.cookie, body, headers);

async function setPhoto(u: U, bytes: Uint8Array = PNG(100)): Promise<string> {
  const res = await putAvatar(u, bytes);
  expect(res.status).toBe(200);
  const { avatarId } = (await res.json()) as { avatarId: string };
  expect(typeof avatarId).toBe('string');
  return avatarId;
}

const me = async (u: U): Promise<Me> => ((await (await get('/api/me', u.cookie)).json()) as { user: Me }).user;
const avatarColumn = async (userId: string) =>
  (await env.DB.prepare('SELECT avatar_id FROM users WHERE id = ?').bind(userId).first<{ avatar_id: string | null }>())?.avatar_id;
const liveAvatarRows = async (userId: string) =>
  (
    await env.DB.prepare(
      "SELECT id, status FROM attachments WHERE uploader_id = ? AND purpose = 'avatar' AND deleted_at IS NULL ORDER BY id",
    )
      .bind(userId)
      .all<{ id: string; status: string }>()
  ).results;
const r2Keys = async (prefix?: string) => (await env.FILES.list(prefix ? { prefix } : undefined)).objects.map((o) => o.key);
const makeAdmin = (id: string) => env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(id).run();

/** The invariant once every call has finished: at most one live avatar row of mine, the one `users.avatar_id` names, and its object alone in R2. */
async function expectSettled(u: U): Promise<string | null> {
  const current = await avatarColumn(u.user.id);
  const rows = await liveAvatarRows(u.user.id);
  if (current === null || current === undefined) {
    expect(rows).toEqual([]);
    expect(await r2Keys(`a/${u.user.id}/`)).toEqual([]);
    return null;
  }
  expect(rows).toEqual([{ id: current, status: 'attached' }]);
  expect(await r2Keys(`a/${u.user.id}/`)).toEqual([`a/${u.user.id}/${current}`]);
  return current;
}

describe('PUT /api/me/avatar', () => {
  it('stores the photo as an attached avatar row with its bytes in R2 under a/<userId>/<id>, and GET /api/me has it', async () => {
    const a = await signup('Alice');
    expect(a.user.avatarId).toBeNull(); // sign-up returns null
    const bytes = PNG(100);
    const id = await setPhoto(a, bytes);
    expect((await me(a)).avatarId).toBe(id);
    const row = await env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(id).first<Record<string, unknown>>();
    expect(row).toMatchObject({
      purpose: 'avatar',
      room_id: null,
      uploader_id: a.user.id,
      kind: 'image',
      mime: 'image/png',
      size: bytes.length,
      status: 'attached',
      message_id: null,
      r2_key: `a/${a.user.id}/${id}`,
      deleted_at: null,
    });
    const obj = await env.FILES.get(`a/${a.user.id}/${id}`);
    expect(new Uint8Array(await obj!.arrayBuffer())).toEqual(bytes);
    expect(await storageUsed(env)).toBe(bytes.length);
  });

  it('changing the photo twice leaves one R2 object and one live row, equal to users.avatar_id; storage counts only it', async () => {
    const a = await signup('Alice');
    const first = await setPhoto(a, PNG(100));
    const second = await setPhoto(a, JPEG(50));
    const third = await setPhoto(a, PNG(30));
    expect(new Set([first, second, third]).size).toBe(3);
    expect(await expectSettled(a)).toBe(third);
    expect(await storageUsed(env)).toBe(PNG(30).length);
    for (const old of [first, second]) {
      expect(await env.DB.prepare('SELECT deleted_at FROM attachments WHERE id = ?').bind(old).first()).toEqual({ deleted_at: expect.any(Number) });
    }
  });

  it('PATCH /me keeps returning avatarId', async () => {
    const a = await signup('Alice');
    const id = await setPhoto(a);
    const res = await SELF.fetch(`${ORIGIN}/api/me`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: a.cookie },
      body: JSON.stringify({ profileName: 'Alicia' }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: Me }).user).toMatchObject({ profileName: 'Alicia', avatarId: id });
  });

  it('accepts JPEG, PNG and WebP; refuses anything else with 400 not_image and keeps nothing', async () => {
    const a = await signup('Alice');
    const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ........');
    for (const ok of [JPEG(20), PNG(20), webp]) expect((await putAvatar(a, ok)).status).toBe(200);
    const kept = await expectSettled(a);

    const gif = new TextEncoder().encode('GIF89a..........');
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const heic = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypheic'), 0, 0, 0, 0]);
    for (const bad of [JUNK(), gif, svg, heic, MP4(), new Uint8Array()]) {
      const res = await putAvatar(a, bad);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'not_image' });
    }
    const noBody = await putAvatar(a, null);
    expect(noBody.status).toBe(400);
    expect(await expectSettled(a)).toBe(kept);
  });

  it('over THUMB_MAX_BYTES → 413 too_large (declared or streamed); exactly the cap is fine', async () => {
    const a = await signup('Alice');
    const big = new Uint8Array(THUMB_MAX_BYTES + 1);
    big.set(PNG(0), 0);
    const res = await putAvatar(a, big);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'too_large' });

    // No Content-Length: reading stops (and the body is cancelled) at the first chunk past the cap.
    const chunk = new Uint8Array(64 * 1024);
    chunk.set(PNG(0), 0);
    let pulled = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        if (pulled >= THUMB_MAX_BYTES * 4) return ctrl.close();
        pulled += chunk.length;
        ctrl.enqueue(chunk.slice());
      },
      cancel() {
        cancelled = true;
      },
    });
    const streamed = await setAvatar(env, a.user.id, new Request(`${ORIGIN}/api/me/avatar`, { method: 'PUT', body: stream }));
    expect(streamed).toEqual({ ok: false, status: 413, error: 'too_large' });
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThanOrEqual(THUMB_MAX_BYTES + 2 * chunk.length); // the chunk past the cap, plus one queued ahead
    expect(await liveAvatarRows(a.user.id)).toEqual([]);
    expect(await r2Keys()).toEqual([]);

    const exact = new Uint8Array(THUMB_MAX_BYTES);
    exact.set(PNG(0), 0);
    expect((await putAvatar(a, exact)).status).toBe(200);
    expect(await storageUsed(env)).toBe(THUMB_MAX_BYTES);
  });

  it('at the block level → 507 storage_full and the old photo is unchanged', async () => {
    const a = await signup('Alice');
    const old = await setPhoto(a, PNG(100));
    await fillStorage(300_000_000 - (await storageUsed(env)) - 50); // 50 bytes of room left
    const res = await putAvatar(a, PNG(100));
    expect(res.status).toBe(507);
    expect(await res.json()).toEqual({ error: 'storage_full' });
    expect(await expectSettled(a)).toBe(old);
    expect((await me(a)).avatarId).toBe(old);
    expect((await getRaw(`/api/files/${old}`, a.cookie)).status).toBe(200);
  });

  it('a failed R2 put removes the new row and keeps the old photo', async () => {
    const a = await signup('Alice');
    const old = await setPhoto(a, PNG(100));
    const failing = {
      ...env,
      FILES: {
        put: async () => {
          throw new Error('r2 down');
        },
        delete: (k: string | string[]) => env.FILES.delete(k),
        get: (k: string) => env.FILES.get(k),
        head: (k: string) => env.FILES.head(k),
        list: (o?: R2ListOptions) => env.FILES.list(o),
      } as unknown as R2Bucket,
    } as Env;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await setAvatar(failing, a.user.id, new Request(`${ORIGIN}/api/me/avatar`, { method: 'PUT', body: JPEG(40) as BodyInit }));
    quiet.mockRestore();
    expect(r).toEqual({ ok: false, status: 500, error: 'upload_failed' });
    expect(await expectSettled(a)).toBe(old);
    expect(await storageUsed(env)).toBe(PNG(100).length);
  });

  it("another PUT's in-flight `uploading` row is never deleted, by PUT or by DELETE, and is never served", async () => {
    const a = await signup('Alice');
    const inflight = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO attachments (id, room_id, uploader_id, purpose, kind, r2_key, mime, size, status, created_at)
       VALUES (?, NULL, ?, 'avatar', 'image', ?, 'image/png', 10, 'uploading', ?)`,
    )
      .bind(inflight, a.user.id, `a/${a.user.id}/${inflight}`, Date.now())
      .run();
    const id = await setPhoto(a);
    expect(await liveAvatarRows(a.user.id)).toEqual(
      [
        { id, status: 'attached' },
        { id: inflight, status: 'uploading' },
      ].sort((x, y) => (x.id < y.id ? -1 : 1)),
    );
    expect((await getRaw(`/api/files/${inflight}`, a.cookie)).status).toBe(404);
    expect((await del('/api/me/avatar', a.cookie)).status).toBe(204);
    expect(await liveAvatarRows(a.user.id)).toEqual([{ id: inflight, status: 'uploading' }]);
  });

  it('PUTs fired in parallel end with exactly one live row, equal to users.avatar_id', async () => {
    const a = await signup('Alice');
    await setPhoto(a, PNG(5));
    const replies = await Promise.all([putAvatar(a, PNG(10)), putAvatar(a, JPEG(20)), putAvatar(a, PNG(30)), putAvatar(a, JPEG(40))]);
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    const current = await expectSettled(a);
    const ids = await Promise.all(replies.map(async (r) => ((await r.json()) as { avatarId: string }).avatarId));
    expect(ids).toContain(current);
    expect((await me(a)).avatarId).toBe(current);
  });

  it('PUTs and DELETEs fired in parallel still end with at most one live row, equal to users.avatar_id', async () => {
    const a = await signup('Alice');
    for (let round = 0; round < 3; round++) {
      const replies = await Promise.all([
        putAvatar(a, PNG(10 + round)),
        del('/api/me/avatar', a.cookie),
        putAvatar(a, JPEG(20 + round)),
        del('/api/me/avatar', a.cookie),
      ]);
      expect(replies.map((r) => r.status)).toEqual([200, 204, 200, 204]);
      await expectSettled(a);
    }
  });

  it('is behind the session and the origin check', async () => {
    const a = await signup('Alice');
    const anon = await fetchPut('/api/me/avatar', PNG(10), {});
    expect(anon.status).toBe(401);
    const foreign = await fetchPut('/api/me/avatar', PNG(10), { Cookie: a.cookie, Origin: 'https://evil.test' });
    expect(foreign.status).toBe(403);
  });
});

function fetchPut(path: string, body: Uint8Array, headers: Record<string, string>): Promise<Response> {
  return SELF.fetch(`${ORIGIN}${path}`, { method: 'PUT', headers: { Origin: ORIGIN, ...headers }, body: body as BodyInit });
}

describe('DELETE /api/me/avatar', () => {
  it('clears avatarId, deletes the row and the R2 object, and answers 204 again when there is none', async () => {
    const a = await signup('Alice');
    const id = await setPhoto(a);
    const res = await del('/api/me/avatar', a.cookie);
    expect(res.status).toBe(204);
    expect((await me(a)).avatarId).toBeNull();
    expect(await expectSettled(a)).toBeNull();
    expect(await r2Keys()).toEqual([]);
    expect(await storageUsed(env)).toBe(0);
    expect(await env.DB.prepare('SELECT deleted_at FROM attachments WHERE id = ?').bind(id).first()).toEqual({ deleted_at: expect.any(Number) });
    expect((await del('/api/me/avatar', a.cookie)).status).toBe(204);
    expect((await del('/api/me/avatar')).status).toBe(401);
  });
});

describe('DELETE when the clean-up fails', () => {
  it('still clears avatarId and reports the change; the stale row goes with the next change', async () => {
    const a = await signup('Alice');
    const id = await setPhoto(a);
    // D1 answers everything but the stale-row query.
    const db = {
      prepare: (sql: string) =>
        sql.includes('id IS NOT (SELECT avatar_id')
          ? {
              bind: () => ({
                all: async () => {
                  throw new Error('d1 down');
                },
              }),
            }
          : env.DB.prepare(sql),
      batch: (stmts: D1PreparedStatement[]) => env.DB.batch(stmts),
    } as unknown as D1Database;
    const logged: string[] = [];
    const quiet = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));
    const changed = await removeAvatar({ ...env, DB: db } as Env, a.user.id);
    quiet.mockRestore();
    expect(changed).toBe(true);
    expect(logged.some((l) => l.includes('avatar-cleanup-failed'))).toBe(true);
    expect((await me(a)).avatarId).toBeNull();
    expect(await liveAvatarRows(a.user.id)).toEqual([{ id, status: 'attached' }]); // left behind, stale

    expect((await del('/api/me/avatar', a.cookie)).status).toBe(204);
    expect(await expectSettled(a)).toBeNull();
    expect(await storageUsed(env)).toBe(0);
  });
});

describe('who sees the photo', () => {
  it('GET /api/friends and GET /api/rooms carry the peer avatarId (null when none)', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const roomId = await befriend(a, b);
    const friendsOf = async (u: U) => ((await (await get('/api/friends', u.cookie)).json()) as { friends: Peer[] }).friends;
    const roomsOf = async (u: U) => (await (await get('/api/rooms', u.cookie)).json()) as RoomSummary[];
    expect((await friendsOf(b))[0]).toMatchObject({ userId: a.user.id, avatarId: null });
    expect((await roomsOf(b))[0]!.peer).toMatchObject({ userId: a.user.id, avatarId: null });

    const id = await setPhoto(a);
    expect((await friendsOf(b))[0]).toMatchObject({ userId: a.user.id, avatarId: id });
    const room = (await roomsOf(b)).find((r) => r.id === roomId)!;
    expect(room.peer).toMatchObject({ userId: a.user.id, avatarId: id });
    expect((await friendsOf(a))[0]).toMatchObject({ userId: b.user.id, avatarId: null });
  });

  it('pending and blocked lists carry it too', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const id = await setPhoto(a);
    await post('/api/friends/requests', { username: b.user.username }, a.cookie);
    const lists = async (u: U) => (await (await get('/api/friends', u.cookie)).json()) as { incoming: Peer[]; blocked: Peer[] };
    expect((await lists(b)).incoming[0]).toMatchObject({ userId: a.user.id, avatarId: id });
    await post(`/api/friends/${a.user.id}/block`, {}, b.cookie);
    expect((await lists(b)).blocked[0]).toMatchObject({ userId: a.user.id, avatarId: id });
  });

  it('the activity actor carries avatarId', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const id = await setPhoto(a);
    await post('/api/friends/requests', { username: b.user.username }, a.cookie);
    const page = (await (await get('/api/activity', b.cookie)).json()) as ActivityPage;
    const item = page.items.find((i) => i.kind === 'friend.request')!;
    expect(item.actor).toMatchObject({ userId: a.user.id, avatarId: id });
  });

  it('the admin user lookup and a code sign-in carry avatarId', async () => {
    const admin = await signup('Admin');
    await makeAdmin(admin.user.id);
    const a = await signup('Alice');
    const id = await setPhoto(a);
    const found = await get(`/api/admin/users/by-username/${a.user.username}`, admin.cookie);
    expect(await found.json()).toMatchObject({ id: a.user.id, avatarId: id });

    const { code } = (await (await post('/api/admin/login-codes', { username: a.user.username }, admin.cookie)).json()) as { code: string };
    const login = await post('/api/login/code', { username: a.user.username, code });
    expect(((await login.json()) as { user: Me }).user.avatarId).toBe(id);
  });

  it('/api/files/:id serves a live avatar to any signed-in user; /thumb, replaced and deleted photos are 404', async () => {
    const a = await signup('Alice');
    const stranger = await signup('Carol');
    const bytes = PNG(200);
    const id = await setPhoto(a, bytes);

    const res = await getRaw(`/api/files/${id}`, stranger.cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('content-disposition')).toBeNull();
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);

    expect((await getRaw(`/api/files/${id}`)).status).toBe(401);
    expect((await getRaw(`/api/files/${id}/thumb`, stranger.cookie)).status).toBe(404);
    expect((await getRaw(`/api/files/${id}/thumb`, a.cookie)).status).toBe(404);

    const next = await setPhoto(a, JPEG(30));
    expect((await getRaw(`/api/files/${id}`, stranger.cookie)).status).toBe(404);
    expect((await getRaw(`/api/files/${next}`, stranger.cookie)).status).toBe(200);
    await del('/api/me/avatar', a.cookie);
    expect((await getRaw(`/api/files/${next}`, stranger.cookie)).status).toBe(404);
  });
});

describe('telling the others', () => {
  async function nextOf(s: TestSocket, t: string): Promise<void> {
    for (let i = 0; i < 10; i++) if ((await s.next()).t === t) return;
    throw new Error(`no ${t}`);
  }

  it('a change and a delete send friends.changed to a friend', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await befriend(a, b);
    const sb = await openSocket(b.cookie);
    await setPhoto(a);
    await nextOf(sb, 'friends.changed');
    expect((await del('/api/me/avatar', a.cookie)).status).toBe(204);
    await nextOf(sb, 'friends.changed');
  });
});

describe('deleting the account', () => {
  it('admin delete removes the photo row and its R2 object', async () => {
    const admin = await signup('Admin');
    await makeAdmin(admin.user.id);
    const a = await signup('Alice');
    const id = await setPhoto(a);
    expect((await del(`/api/admin/users/${a.user.id}`, admin.cookie)).status).toBe(204);
    expect(await env.DB.prepare('SELECT deleted_at FROM attachments WHERE id = ?').bind(id).first()).toEqual({ deleted_at: expect.any(Number) });
    expect(await r2Keys()).toEqual([]);
    expect(await storageUsed(env)).toBe(0);
  });
});
