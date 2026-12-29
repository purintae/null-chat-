import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import type { RoomSummary } from '../../src/shared/protocol';
import { blobKey } from '../../src/worker/files/service';
import { UserHub } from '../../src/worker/do/userhub';
import { befriend, PNG, sendMsg, upload } from './files-helpers';
import { ORIGIN, del, get, openSocket, post, signup, type Me } from './helpers';

async function makeAdmin(userId: string): Promise<void> {
  await env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(userId).run();
}

describe('admin login codes', () => {
  it('admin code logs in once; reuse is 401', async () => {
    const admin = await signup('Admin');
    await makeAdmin(admin.user.id);
    const target = await signup('Target');

    const created = await post('/api/admin/login-codes', { username: target.user.username }, admin.cookie);
    expect(created.status).toBe(200);
    const { code, expiresAt } = (await created.json()) as { code: string; expiresAt: number };
    expect(code).toMatch(/^\d{8}$/);
    expect(expiresAt - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(15 * 60_000);

    const stored = await env.DB.prepare('SELECT code_hash FROM login_codes').all<{ code_hash: string }>();
    expect(stored.results.some((r) => r.code_hash.includes(code))).toBe(false);

    const ok = await post('/api/login/code', { username: target.user.username, code });
    expect(ok.status).toBe(200);
    const cookie = (ok.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect(cookie).toContain('nc_session=');
    const { user } = (await ok.json()) as { user: Me };
    expect(user.id).toBe(target.user.id);
    const meRes = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: cookie } });
    expect(meRes.status).toBe(200);

    const again = await post('/api/login/code', { username: target.user.username, code });
    expect(again.status).toBe(401);
    expect(await again.json()).toEqual({ error: 'invalid' });
  });

  it('wrong code and expired code are 401', async () => {
    const admin = await signup('Admin');
    await makeAdmin(admin.user.id);
    const target = await signup('Target');
    const res = await post('/api/admin/login-codes', { username: target.user.username }, admin.cookie);
    const { code } = (await res.json()) as { code: string };
    expect((await post('/api/login/code', { username: target.user.username, code: '00000000' })).status).toBe(401);
    await env.DB.prepare('UPDATE login_codes SET expires_at = ?').bind(Date.now() - 1).run();
    expect((await post('/api/login/code', { username: target.user.username, code })).status).toBe(401);
  });

  it('non-admin cannot create login codes (403)', async () => {
    const u = await signup('Plain');
    const other = await signup('Other');
    const res = await post('/api/admin/login-codes', { username: other.user.username }, u.cookie);
    expect(res.status).toBe(403);
    expect((await post('/api/admin/login-codes', { username: other.user.username })).status).toBe(401);
  });
});

describe('admin disable', () => {
  it('disabled user: sessions revoked, socket closed, cannot sign in again', async () => {
    const admin = await signup('Admin');
    await makeAdmin(admin.user.id);
    const target = await signup('Target');
    const sock = await openSocket(target.cookie);

    const res = await post(`/api/admin/users/${target.user.id}/disable`, {}, admin.cookie);
    expect(res.status).toBe(204);

    expect((await sock.closed).code).toBe(4001);
    const meRes = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: target.cookie } });
    expect(meRes.status).toBe(401);

    const codeRes = await post('/api/admin/login-codes', { username: target.user.username }, admin.cookie);
    expect(codeRes.status).toBe(404);
    const reqRes = await post('/api/login/request', { username: target.user.username });
    const created = (await reqRes.json()) as { requestId: string; pollSecret: string };
    const row = await env.DB.prepare('SELECT user_id FROM login_requests WHERE id = ?')
      .bind(created.requestId)
      .first<{ user_id: string | null }>();
    expect(row?.user_id).toBeNull();
  });

  it('kickAll clears the rows, and a revoked hub takes no more', async () => {
    const admin = await signup('Admin');
    await makeAdmin(admin.user.id);
    const [target, friend] = [await signup('Target'), await signup('Friend')];
    const roomId = await befriend(target, friend);
    const me = target.user.id;
    const hub = env.USER_HUB.get(env.USER_HUB.idFromName(me));
    const put = () =>
      hub.schedulePut(me, { id: crypto.randomUUID(), roomId, peerId: friend.user.id, text: 'later', replyToId: null, sendAt: Date.now() + 3_600_000 });
    const stored = () =>
      runInDurableObject(hub, async (_i, s) => ({ rows: s.storage.sql.exec('SELECT id FROM scheduled').toArray(), alarm: await s.storage.getAlarm() }));
    expect((await put()).ok).toBe(true);
    expect((await stored()).alarm).not.toBeNull();

    expect((await post(`/api/admin/users/${me}/disable`, {}, admin.cookie)).status).toBe(204);
    expect(await stored()).toEqual({ rows: [], alarm: null });
    // A disabled person's rooms stay open, so only the hub can refuse.
    expect(await put()).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await stored()).toEqual({ rows: [], alarm: null });
  });

  it('non-admin cannot disable', async () => {
    const u = await signup('Plain');
    const other = await signup('Other');
    expect((await post(`/api/admin/users/${other.user.id}/disable`, {}, u.cookie)).status).toBe(403);
  });
});

describe('admin lookup by username', () => {
  it('returns id, username, profileName and disabledAt (200)', async () => {
    const admin = await signup('Admin');
    await makeAdmin(admin.user.id);
    const target = await signup('Target');
    const res = await get(`/api/admin/users/by-username/${target.user.username.toUpperCase()}`, admin.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: target.user.id,
      username: target.user.username,
      profileName: 'Target',
      avatarId: null,
      disabledAt: null,
    });
    await post(`/api/admin/users/${target.user.id}/disable`, {}, admin.cookie);
    const after = (await (await get(`/api/admin/users/by-username/${target.user.username}`, admin.cookie)).json()) as {
      disabledAt: number | null;
    };
    expect(after.disabledAt).toEqual(expect.any(Number));
  });

  it('non-admin is 403, signed-out is 401', async () => {
    const u = await signup('Plain');
    const other = await signup('Other');
    expect((await get(`/api/admin/users/by-username/${other.user.username}`, u.cookie)).status).toBe(403);
    expect((await get(`/api/admin/users/by-username/${other.user.username}`)).status).toBe(401);
  });

  it('unknown username is 404', async () => {
    const admin = await signup('Admin');
    await makeAdmin(admin.user.id);
    expect((await get('/api/admin/users/by-username/nobody22', admin.cookie)).status).toBe(404);
  });
});

describe('admin delete', () => {
  /** Alice and Bob are friends, Alice and Carol too; Bob is deleted by an admin. */
  async function setup() {
    const admin = await signup('Admin');
    await makeAdmin(admin.user.id);
    const [alice, bob, carol] = [await signup('Alice'), await signup('Bob'), await signup('Carol')];
    const dead = await befriend(alice, bob);
    const live = await befriend(alice, carol);
    const remove = () => del(`/api/admin/users/${bob.user.id}`, admin.cookie);
    const summary = async (id: string) =>
      (await (await get('/api/rooms', alice.cookie)).json<RoomSummary[]>()).find((r) => r.id === id)!;
    return { alice, bob, carol, dead, live, remove, summary };
  }
  const room = (id: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(id));

  it('closes the direct room for the friend who stays, and leaves their other rooms open', async () => {
    const t = await setup();
    await room(t.dead).send(t.bob.user.id, { id: crypto.randomUUID(), text: 'from bob' });
    expect((await t.remove()).status).toBe(204);

    expect(await room(t.dead).canSend(t.alice.user.id)).toBe(false);
    expect(await room(t.dead).send(t.alice.user.id, { id: crypto.randomUUID(), text: 'anyone?' })).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await t.summary(t.dead)).toMatchObject({ canSend: false, peer: { username: '' }, lastMessage: { text: 'from bob' } });
    expect(await t.summary(t.live)).toMatchObject({ canSend: true });
  });

  it('tells the friend only once the files are gone, so their device can not fetch them again', async () => {
    const t = await setup();
    const file = await upload(t.bob, t.dead, PNG());
    const bob = await openSocket(t.bob.cookie);
    await sendMsg(bob, t.dead, { text: 'photo', attachmentIds: [file] });
    // Whether the file is still stored at the moment the news arrives.
    let stored: boolean | undefined;
    const deliver = UserHub.prototype.deliver;
    const spy = vi.spyOn(UserHub.prototype, 'deliver').mockImplementation(async function (this: UserHub, m) {
      if (m.t === 'friends.changed') stored = (await env.FILES.head(blobKey(t.dead, file))) !== null;
      return deliver.call(this, m);
    });
    await t.remove();
    spy.mockRestore();
    expect(stored).toBe(false);
  });

  it('refuses a forward into the room of a deleted account', async () => {
    const t = await setup();
    const id = crypto.randomUUID();
    await room(t.live).send(t.carol.user.id, { id, text: 'original' });
    await t.remove();
    const start = await post(`/api/rooms/${t.live}/forward`, { messageId: id, editedAt: null, text: 'original', note: '' }, t.alice.cookie);
    const { token } = await start.json<{ token: string }>();
    expect(await (await post(`/api/forward/${token}/${t.dead}`, {}, t.alice.cookie)).json()).toEqual({ status: 'failed' });
    expect(await room(t.dead).history(t.alice.user.id, {})).toHaveLength(0);
  });

  it('a room left open by an earlier deletion closes when the friend next loads their rooms', async () => {
    const t = await setup();
    await t.remove();
    // What a deletion before this fix left behind.
    await room(t.dead).setCanSend(t.alice.user.id, true);

    expect(await t.summary(t.dead)).toMatchObject({ canSend: false });
    expect(await room(t.dead).canSend(t.alice.user.id)).toBe(false);
    expect(await room(t.live).canSend(t.alice.user.id)).toBe(true);
  });
});
