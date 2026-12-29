import { createExecutionContext, env, runDurableObjectAlarm, runInDurableObject, SELF, waitOnExecutionContext } from 'cloudflare:test';
import { expect, it, vi } from 'vitest';
import type { ActivityPage } from '../../src/shared/activity';
import { SCHEDULED_MAX } from '../../src/shared/limits';
import type { ScheduledMessage, ServerMsg } from '../../src/shared/protocol';
import { restoringKey } from '../../src/worker/do/schedule';
import type { UserHub } from '../../src/worker/do/userhub';
import { unfriend } from '../../src/worker/friends/service';
import worker from '../../src/worker/index';
import { befriend } from './files-helpers';
import { del, get, openSocket, ORIGIN, post, signup, type TestSocket } from './helpers';
import { capture, decrypt, hubOf, newSub, send, subscribe } from './push-helpers';

const HOUR = 60 * 60_000;
const WORDS = 'secret words';
const uuid = () => crypto.randomUUID();

/** Alice, who schedules, Mint, and their room. */
async function setup() {
  const alice = await signup('Alice');
  const mint = await signup('Mint');
  const roomId = await befriend(alice, mint);
  const base = `/api/rooms/${roomId}/scheduled`;
  const hub = hubOf(alice);
  const list = (cookie = alice.cookie) => get(base, cookie);
  const put = (id: string, body: object = {}, cookie = alice.cookie) =>
    send('PUT', `${base}/${id}`, { text: WORDS, sendAt: Date.now() + HOUR, ...body }, cookie);
  const patch = (id: string, body: unknown, cookie = alice.cookie) => send('PATCH', `${base}/${id}`, body, cookie);
  const cancel = (id: string, cookie = alice.cookie) => del(`${base}/${id}`, cookie);
  const sendNow = (id: string, cookie = alice.cookie) => post(`${base}/${id}/send`, {}, cookie);
  /** Schedules one that has to work, and gives its id. */
  const add = async () => {
    const id = uuid();
    const res = await put(id);
    if (res.status !== 200) throw new Error(`put: ${res.status}`);
    return id;
  };
  /** Its time has come: the alarm runs. */
  const due = async (id: string) => {
    await runInDurableObject(hub, (_i, s) => {
      const at = Date.now() - 1000;
      s.storage.sql.exec('UPDATE scheduled SET send_at = ?, next_at = ? WHERE id = ?', at, at, id);
    });
    await runDurableObjectAlarm(hub);
  };
  /** The failures in Alice's activity list. */
  const notices = async () => (await hub.activityPage(null, 30)).rows.filter((r) => r.kind === 'schedule.failed');
  return { alice, mint, roomId, base, hub, list, put, patch, cancel, sendNow, add, due, notices };
}

const items = async (res: Response): Promise<ScheduledMessage[]> => {
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  return ((await res.json()) as { items: ScheduledMessage[] }).items;
};
const refusal = async (res: Response) => [res.status, ((await res.json()) as { error: string }).error];
const idle = (hub: DurableObjectStub<UserHub>) => runInDurableObject(hub, (inst: UserHub) => inst.pushIdle());

it('schedule, list, edit, move, send now and cancel', async () => {
  const t = await setup();
  const sockets = [await openSocket(t.alice.cookie), await openSocket(t.alice.cookie)];
  const told = async (): Promise<void> => {
    for (const s of sockets) {
      let m: ServerMsg;
      do m = await s.next();
      while (m.t === 'events');
      expect(m).toEqual({ t: 'scheduled.changed', roomId: t.roomId });
    }
  };
  const [one, two] = [uuid(), uuid()];
  const first = Date.now() + HOUR;
  expect(await items(await t.put(one, { sendAt: first }))).toMatchObject([
    { id: one, roomId: t.roomId, text: WORDS, replyToId: null, sendAt: first, state: 'waiting' },
  ]);
  await told();
  const reply = uuid();
  const both = await items(await t.put(two, { sendAt: first + HOUR, replyToId: reply }));
  expect(both).toMatchObject([{ id: one }, { id: two, replyToId: reply }]);
  await told();
  expect(await items(await t.list())).toEqual(both);

  expect(await items(await t.patch(one, { text: 'edited' }))).toMatchObject([{ id: one, text: 'edited', sendAt: first }, { id: two }]);
  await told();
  const later = first + 2 * HOUR;
  expect(await items(await t.patch(one, { sendAt: later }))).toMatchObject([{ id: two }, { id: one, sendAt: later }]);
  await told();
  expect(await items(await t.sendNow(one))).toMatchObject([{ id: two }]);
  await told();
  expect(await items(await t.cancel(two))).toEqual([]);
  await told();
  expect(await items(await t.list())).toEqual([]);
  for (const s of sockets) s.ws.close();
});

it('the friend and a stranger see none of it', async () => {
  const t = await setup();
  const eve = await signup('Eve');
  const theirs: TestSocket = await openSocket(t.mint.cookie);
  const id = await t.add();

  expect(await items(await t.list(t.mint.cookie))).toEqual([]);
  const gone = [404, 'not_found'];
  expect(await refusal(await t.patch(id, { text: 'x' }, t.mint.cookie))).toEqual(gone);
  expect(await refusal(await t.cancel(id, t.mint.cookie))).toEqual(gone);
  expect(await refusal(await t.sendNow(id, t.mint.cookie))).toEqual(gone);

  for (const res of [
    await t.list(eve.cookie),
    await t.put(uuid(), {}, eve.cookie),
    await t.patch(id, { text: 'x' }, eve.cookie),
    await t.cancel(id, eve.cookie),
    await t.sendNow(id, eve.cookie),
  ]) {
    expect(await refusal(res)).toEqual(gone);
  }
  expect((await get(t.base)).status).toBe(401);
  expect(await items(await t.list())).toMatchObject([{ id, text: WORDS }]);
  await expect(theirs.next()).rejects.toThrow('timed out');
  theirs.ws.close();
});

it('every refusal has its status', async () => {
  const t = await setup();
  const id = await t.add();
  const invalid = [400, 'invalid'];
  for (const res of [await t.put('nope'), await t.patch('nope', { text: 'x' }), await t.cancel('nope'), await t.sendNow('nope')]) {
    expect(await refusal(res)).toEqual(invalid);
  }
  const raw = (method: string) =>
    SELF.fetch(`${ORIGIN}${t.base}/${id}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: t.alice.cookie },
      body: 'not json',
    });
  for (const res of [
    await raw('PUT'),
    await raw('PATCH'),
    await t.patch(id, null),
    await t.patch(id, {}),
    await t.patch(id, { sendAt: '9' }),
    await t.patch(id, { text: 5 }),
    await t.put(id, { sendAt: '9' }),
    await t.put(id, { text: 5 }),
    await t.put(id, { replyToId: 5 }),
    await t.put(id, { replyToId: 'x'.repeat(65) }),
    await t.put(id, { sendAt: Date.now() - 1 }),
  ]) {
    expect(await refusal(res)).toEqual(invalid);
  }

  const missing = [404, 'not_found'];
  expect(await refusal(await t.patch(uuid(), { text: 'x' }))).toEqual(missing);
  expect(await refusal(await t.cancel(uuid()))).toEqual(missing);
  expect(await refusal(await t.sendNow(uuid()))).toEqual(missing);

  const sent = await t.add();
  expect((await t.sendNow(sent)).status).toBe(200);
  expect(await refusal(await t.put(sent))).toEqual([409, 'sent']);
  for (let i = 1; i < SCHEDULED_MAX; i++) await t.add();
  expect(await refusal(await t.put(uuid()))).toEqual([409, 'full']);

  // The room can not be asked, then the hub itself fails: neither says that nothing is there.
  const unavailable = [503, 'unavailable'];
  await runInDurableObject(t.hub, (inst: UserHub) => {
    inst.schedule.roomOf = () => ({
      send: () => Promise.reject(new Error('Network connection lost.')),
      sendState: () => Promise.reject(new Error('Network connection lost.')),
    });
  });
  expect(await refusal(await t.put(uuid()))).toEqual(unavailable);
  // From the Worker's side: a hub that really throws also prints a stack trace in the test run.
  const broken = { scheduleList: () => Promise.reject(new Error('broken')) } as unknown as DurableObjectStub<UserHub>;
  const hubs = vi.spyOn(env.USER_HUB, 'get').mockReturnValue(broken);
  const res = await t.list();
  hubs.mockRestore();
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(await refusal(res)).toEqual(unavailable);

  const other = await setup();
  await unfriend(env, other.alice.user.id, other.mint.user.id);
  expect(await refusal(await other.put(uuid()))).toEqual([403, 'not_allowed']);
});

it('while their hub is being restored a person sees the list, and can change nothing', async () => {
  const t = await setup();
  const [id, wasSent] = [await t.add(), await t.add()];
  // Back from the past: the room has this one already.
  await env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(t.roomId)).send(t.alice.user.id, { id: wasSent, text: WORDS });
  const before = await items(await t.list());
  const key = restoringKey(t.alice.user.id);
  await env.DB.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').bind(key, '1').run();
  for (const res of [
    await t.put(uuid()),
    await t.put(id, { text: 'other' }),
    await t.patch(id, { text: 'other' }),
    await t.patch(id, { sendAt: Date.now() + 2 * HOUR }),
    await t.cancel(wasSent),
    await t.sendNow(id),
  ]) {
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await refusal(res)).toEqual([503, 'unavailable']);
  }
  expect(await items(await t.list())).toEqual(before);
  // Only their own hub: the friend goes on as usual.
  expect((await t.put(uuid(), {}, t.mint.cookie)).status).toBe(200);
  await env.DB.prepare('DELETE FROM app_state WHERE key = ?').bind(key).run();
  expect(await items(await t.cancel(id))).toMatchObject([{ id: wasSent }]);
});

it('when D1 can not say who is in the room, the answer is 503', async () => {
  const t = await setup();
  const DB = {
    prepare: (q: string) => {
      if (/room_members/.test(q)) throw new Error('D1 down');
      return env.DB.prepare(q);
    },
  } as unknown as D1Database;
  for (const method of ['GET', 'DELETE']) {
    const ctx = createExecutionContext();
    const path = method === 'GET' ? t.base : `${t.base}/${uuid()}`;
    const req = new Request(`${ORIGIN}${path}`, { method, headers: { Origin: ORIGIN, Cookie: t.alice.cookie } });
    const res = await worker.fetch(req as never, { ...env, DB }, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await refusal(res)).toEqual([503, 'unavailable']);
  }
});

it('a hub that never had a socket can hold a scheduled message', async () => {
  const t = await setup();
  const id = await t.add();
  await t.due(id);
  expect(await items(await t.list())).toEqual([]);
  const res = await get(`/api/rooms/${t.roomId}/messages`, t.mint.cookie);
  expect(await res.text()).toContain(id);
});

it('a failure is told once per schedule, by push and in the log', async () => {
  const t = await setup();
  const sub = await newSub();
  await subscribe(t.alice.cookie, sub);
  const pushes = await capture(t.alice);
  const id = await t.add();
  await unfriend(env, t.alice.user.id, t.mint.user.id);

  await t.due(id);
  await idle(t.hub);
  expect(await t.notices()).toHaveLength(1);
  expect(pushes).toHaveLength(1);
  await runInDurableObject(t.hub, (inst: UserHub) => inst.alarm());
  await idle(t.hub);
  expect(await t.notices()).toHaveLength(1);
  expect(pushes).toHaveLength(1);

  expect((await t.patch(id, { sendAt: Date.now() + HOUR })).status).toBe(200);
  await t.due(id);
  await idle(t.hub);
  expect(await t.notices()).toHaveLength(2);
  expect(pushes).toHaveLength(2);

  const page = (await (await get('/api/activity', t.alice.cookie)).json()) as ActivityPage;
  const shown = page.items.filter((i) => i.kind === 'schedule.failed');
  expect(shown[0]).toMatchObject({
    refId: id,
    data: { roomId: t.roomId },
    actor: { userId: t.mint.user.id, profileName: 'Mint' },
    resolution: null,
  });
  expect(shown[0]!.data).toEqual({ roomId: t.roomId });
  expect(JSON.stringify(page)).not.toContain(WORDS);
});

it('the notice is stored in the step that the hub is told of the failure', async () => {
  const t = await setup();
  // `Schedule` calls this hook in the step that marks the row: a row added later could be lost with the hub.
  const stored = await runInDurableObject(t.hub, async (inst: UserHub, s) => {
    const on = (inst.schedule as unknown as { on: { failed(r: object): Promise<void> } }).on;
    const told = on.failed({ id: uuid(), roomId: t.roomId, peerId: t.mint.user.id });
    const { n } = s.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM activity WHERE kind = 'schedule.failed'").one();
    await told;
    return n;
  });
  expect(stored).toBe(1);
});

/** What Alice gets when her scheduled message to Mint meets a room that `close` has closed. */
async function failure(close: (t: Awaited<ReturnType<typeof setup>>) => Promise<unknown>) {
  const t = await setup();
  const sub = await newSub();
  await subscribe(t.alice.cookie, sub);
  const pushes = await capture(t.alice);
  const id = await t.add();
  await close(t);
  await t.due(id);
  await idle(t.hub);
  expect(pushes).toHaveLength(1);
  return { ...t, id, payload: await decrypt(pushes[0]!.body, sub), rows: await t.notices() };
}

it('blocked and unfriended read the same', async () => {
  const blocked = await failure(async (t) => {
    expect((await post(`/api/friends/${t.alice.user.id}/block`, {}, t.mint.cookie)).status).toBeLessThan(300);
  });
  const unfriended = await failure((t) => unfriend(env, t.mint.user.id, t.alice.user.id));
  const anonymous = (f: Awaited<ReturnType<typeof failure>>) => {
    const { id: _row, createdAt: _at, actorUserId, ...row } = f.rows[0]!;
    expect(actorUserId).toBe(f.mint.user.id);
    return JSON.stringify([f.payload, row]).replaceAll(f.roomId, 'ROOM').replaceAll(f.id, 'ID');
  };
  expect(anonymous(blocked)).toBe(anonymous(unfriended));
});

it('the push names no words of the message; a deleted friend has no name', async () => {
  const f = await failure((t) => unfriend(env, t.alice.user.id, t.mint.user.id));
  expect(f.payload.notification).toEqual({
    title: 'ส่งข้อความที่ตั้งเวลาไว้ถึง Mint ไม่ได้',
    body: 'แตะเพื่อดูในรายการรอส่ง',
    navigate: `/r/${f.roomId}/scheduled`,
    tag: `scheduled:${f.id}`,
  });
  expect(f.payload.data).toEqual({ kind: 'schedule.failed' });
  expect(JSON.stringify([f.payload, f.rows])).not.toContain(WORDS);

  const gone = await failure(async (t) => {
    const admin = await signup('Admin');
    await env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(admin.user.id).run();
    expect((await del(`/api/admin/users/${t.mint.user.id}`, admin.cookie)).status).toBe(204);
  });
  expect(gone.payload.notification.title).toBe('ส่งข้อความที่ตั้งเวลาไว้ไม่ได้');
  expect(gone.payload.notification.body).toBe('แตะเพื่อดูในรายการรอส่ง');
});

it('sending now into a closed room answers 403 and logs nothing', async () => {
  const t = await setup();
  const id = await t.add();
  await unfriend(env, t.alice.user.id, t.mint.user.id);
  expect(await refusal(await t.sendNow(id))).toEqual([403, 'not_allowed']);
  expect(await t.notices()).toEqual([]);
  expect(await items(await t.list())).toMatchObject([{ id, state: 'failed' }]);
});
