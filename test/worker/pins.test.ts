import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { expect, it } from 'vitest';
import type { RoomEvent, RoomPins } from '../../src/shared/protocol';
import { befriend } from './files-helpers';
import { del, get, openSocket, ORIGIN, post, put, signup, type TestSocket } from './helpers';

type Room = Awaited<ReturnType<typeof fixture>>['room'];
const uuid = () => crypto.randomUUID();

/** A room of two people, `a` and `b`; `say` sends a message and gives its id. */
async function fixture() {
  const roomId = uuid();
  const [a, b] = [uuid(), uuid()];
  const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
  await room.init(roomId, [a, b].map((userId) => ({ userId, role: 'member' as const })));
  const say = async (who: string, text: string) => {
    const id = uuid();
    const res = await room.send(who, { id, text });
    if (!res.ok) throw new Error(res.reason);
    return id;
  };
  return { roomId, room, a, b, say };
}
const ids = async (room: Room, who: string) => {
  const r = await room.pins(who);
  if (!r.ok) throw new Error(r.reason);
  return r.state.pins.map((p) => p.messageId);
};
const eventsAfter = async (room: Room, who: string, cursor: number): Promise<RoomEvent[]> => {
  const r = await room.eventsSince(who, cursor);
  if (r.reset) throw new Error('reset');
  return r.events;
};
const cursorOf = async (room: Room, who: string) => (await room.summary(who))!.lastCursor;

it('either member pins and unpins any message, newest last', async () => {
  const { room, a, b, say } = await fixture();
  expect(await room.pins(a)).toEqual({ ok: true, state: { version: 0, pins: [], messages: [] } });
  const [m1, m2] = [await say(b, 'first'), await say(a, 'second')];
  // The order is the order of pinning, not of sending.
  await room.pin(a, m2);
  const both = await room.pin(b, m1);
  expect(both).toMatchObject({
    ok: true,
    state: {
      pins: [{ messageId: m2, seq: 2, by: a, at: expect.any(Number) }, { messageId: m1, seq: 1, by: b }],
      messages: [{ id: m2, text: 'second' }, { id: m1, text: 'first' }],
    },
  });
  expect(await room.pins(a)).toEqual(both);
  expect(await room.unpin(b, m2)).toMatchObject({ ok: true, state: { pins: [{ messageId: m1 }] } });
  expect(await ids(room, a)).toEqual([m1]);
});

it('pinning twice or unpinning a message that is not pinned changes nothing', async () => {
  const { room, a, b, say } = await fixture();
  const [m1, m2, m3, m4] = [await say(a, '1'), await say(a, '2'), await say(a, '3'), await say(a, '4')];
  for (const m of [m1, m2, m3]) await room.pin(a, m);
  const before = await room.pins(a);
  const cursor = await cursorOf(room, a);
  expect(await room.pin(b, m1)).toEqual(before);
  // Already pinned by the other person meanwhile: the one named to go stays.
  expect(await room.pin(b, m3, m1)).toEqual(before);
  expect(await room.unpin(b, m4)).toEqual(before);
  expect(await cursorOf(room, a)).toBe(cursor);
});

it('a fourth pin is refused with the current pins, and replaces only the one named', async () => {
  const { room, a, b, say } = await fixture();
  const [m1, m2, m3, m4] = [await say(a, '1'), await say(a, '2'), await say(a, '3'), await say(a, '4')];
  for (const m of [m1, m2, m3]) await room.pin(a, m);
  const cursor = await cursorOf(room, a);
  expect(await room.pin(b, m4)).toMatchObject({ ok: false, reason: 'full', state: { pins: [{ messageId: m1 }, { messageId: m2 }, { messageId: m3 }], messages: [{ id: m1 }, { id: m2 }, { id: m3 }] } });
  expect(await cursorOf(room, a)).toBe(cursor);
  await room.pin(b, m4, m1);
  expect(await ids(room, a)).toEqual([m2, m3, m4]);
  expect((await eventsAfter(room, a, cursor)).map((e) => e.kind)).toEqual(['room.pins']);
});

it('a stale replace asks again, and removes nothing when there is room', async () => {
  const { room, a, b, say } = await fixture();
  const [m1, m2, m3, m4, m5] = [await say(a, '1'), await say(a, '2'), await say(a, '3'), await say(a, '4'), await say(a, '5')];
  for (const m of [m1, m2, m3]) await room.pin(a, m);
  await room.pin(a, m4, m1); // the other device replaced m1 first
  expect(await room.pin(b, m5, m1)).toMatchObject({ ok: false, reason: 'full', state: { pins: [{ messageId: m2 }, { messageId: m3 }, { messageId: m4 }] } });
  await room.unpin(a, m3);
  expect(await room.pin(b, m5, m2)).toMatchObject({ ok: true });
  expect(await ids(room, a)).toEqual([m2, m4, m5]);
});

it('two pins at once never pass three', async () => {
  const { room, a, b, say } = await fixture();
  const [m1, m2, m3, m4] = [await say(a, '1'), await say(a, '2'), await say(a, '3'), await say(a, '4')];
  await room.pin(a, m1);
  await room.pin(a, m2);
  const results = await Promise.all([room.pin(a, m3), room.pin(b, m4)]);
  expect(results.map((r) => (r.ok ? 'ok' : r.reason)).sort()).toEqual(['full', 'ok']);
  expect(await ids(room, a)).toHaveLength(3);
});

it('the event carries every pin, the actor and no text', async () => {
  const { room, a, b, say } = await fixture();
  const [m1, m2] = [await say(b, 'the secret plan'), await say(b, 'another')];
  await room.pin(b, m1);
  const cursor = await cursorOf(room, a);
  const r = await room.pin(a, m2);
  if (!r.ok) throw new Error(r.reason);
  const events = await eventsAfter(room, a, cursor);
  expect(events).toEqual([{ cursor: cursor + 1, kind: 'room.pins', pins: r.state.pins, actor: a }]);
  expect(r.state.version).toBe(cursor + 1);
  expect(JSON.stringify(events)).not.toContain('another');
});

it('an edit keeps the pin; an unsend removes it with its content and moves the version', async () => {
  const { room, a, b, say } = await fixture();
  const [m1, m2] = [await say(a, 'meet on friday'), await say(a, 'other')];
  await room.pin(b, m1);
  await room.pin(b, m2);
  await room.edit(a, m1, 'meet on monday');
  expect(await room.pins(b)).toMatchObject({ ok: true, state: { pins: [{ messageId: m1 }, { messageId: m2 }], messages: [{ text: 'meet on monday' }, {}] } });
  const cursor = await cursorOf(room, a);
  await room.unsend(a, m1);
  const events = await eventsAfter(room, b, cursor);
  expect(events.map((e) => e.kind)).toEqual(['message.deleted']);
  expect(await room.pins(b)).toMatchObject({ ok: true, state: { version: events[0]!.cursor, pins: [{ messageId: m2 }] } });
  await runInDurableObject(room, (_, state) => {
    const all = ['pins', 'events', 'messages'].flatMap((t) => state.storage.sql.exec(`SELECT * FROM ${t}`).toArray());
    expect(JSON.stringify(all)).not.toMatch(/friday|monday/);
    expect(state.storage.sql.exec('SELECT message_id FROM pins').toArray()).toEqual([{ message_id: m2 }]);
  });
  // Unsending a message that is not pinned leaves the pins as they were.
  const version = events[0]!.cursor;
  await room.unsend(a, await say(a, 'third'));
  expect(await room.pins(b)).toMatchObject({ ok: true, state: { version } });
});

it('a pin row left by an older version is not shown and does not count', async () => {
  const { room, a, say } = await fixture();
  const [gone, m1, m2, m3] = [await say(a, 'gone'), await say(a, '1'), await say(a, '2'), await say(a, '3')];
  await room.pin(a, gone);
  // What a version without pins does on unsend: the message goes, its pin row stays.
  await runInDurableObject(room, (_, state) => {
    state.storage.sql.exec("UPDATE messages SET text = NULL, deleted_at = 1 WHERE id = ?", gone);
  });
  expect(await ids(room, a)).toEqual([]);
  for (const m of [m1, m2, m3]) expect(await room.pin(a, m)).toMatchObject({ ok: true });
  expect(await ids(room, a)).toEqual([m1, m2, m3]);
});

it('outsiders, closed rooms, unsent and unknown messages are refused', async () => {
  const { room, a, b, say } = await fixture();
  const [m1, m2, unsent] = [await say(a, '1'), await say(a, '2'), await say(a, '3')];
  await room.pin(a, m1);
  await room.unsend(a, unsent);
  const no = { ok: false, reason: 'not_allowed' };
  expect(await room.pins('outsider')).toEqual(no);
  expect(await room.pin('outsider', m2)).toEqual(no);
  expect(await room.unpin('outsider', m1)).toEqual(no);
  expect(await room.pin(a, unsent)).toEqual({ ok: false, reason: 'not_found' });
  expect(await room.pin(a, uuid())).toEqual({ ok: false, reason: 'not_found' });
  await room.setCanSend(b, false);
  expect(await room.pin(b, m2)).toEqual(no);
  expect(await room.unpin(b, m1)).toEqual(no);
  expect(await ids(room, b)).toEqual([m1]);
});

it('pins change no unread count, no last message and no activity', async () => {
  const { room, a, b, say } = await fixture();
  const m1 = await say(a, '1');
  const { lastCursor: _, ...before } = (await room.summary(b))!;
  await room.pin(a, m1);
  await room.unpin(a, m1);
  expect(await room.summary(b)).toMatchObject(before);
  const hub = env.USER_HUB.get(env.USER_HUB.idFromName(b));
  expect((await hub.activityPage(null, 30)).rows).toHaveLength(0);
});

// ---- over HTTP ----

async function friends() {
  const [ann, bo] = [await signup('Ann'), await signup('Bo')];
  const roomId = await befriend(ann, bo);
  const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
  const say = async (text: string) => {
    const id = uuid();
    await room.send(ann.user.id, { id, text });
    return id;
  };
  return { ann, bo, roomId, room, say, path: (id?: string) => `/api/rooms/${roomId}/pins${id ? `/${id}` : ''}` };
}
const read = async (res: Response | Promise<Response>) => {
  const r = await res;
  return { status: r.status, body: (await r.json()) as RoomPins & { error?: string; pins: unknown } };
};
const idsIn = (p: RoomPins) => p.pins.map((x) => x.messageId);

it('pins over HTTP: put, get, replace, delete', async () => {
  const { ann, bo, say, path } = await friends();
  const [m1, m2, m3, m4] = [await say('1'), await say('2'), await say('3'), await say('4')];
  for (const m of [m1, m2, m3]) expect((await put(path(m), {}, ann.cookie)).status).toBe(200);
  const listed = await get(path(), bo.cookie);
  expect(listed.headers.get('Cache-Control')).toBe('no-store');
  const now = (await listed.json()) as RoomPins;
  expect(idsIn(now)).toEqual([m1, m2, m3]);
  expect(await read(put(path(m4), {}, bo.cookie))).toEqual({ status: 409, body: { error: 'full', pins: now } });
  const swapped = await read(put(path(m4), { replace: m1 }, bo.cookie));
  expect(swapped.status).toBe(200);
  expect(idsIn(swapped.body)).toEqual([m2, m3, m4]);
  expect(idsIn((await read(del(path(m3), ann.cookie))).body)).toEqual([m2, m4]);
});

it('a stranger gets 404 for all three, whether or not the room exists', async () => {
  const { ann, say, path, roomId } = await friends();
  const m1 = await say('1');
  await put(path(m1), {}, ann.cookie);
  const cat = await signup('Cat');
  for (const call of [(p: string) => get(p.replace(`/${m1}`, ''), cat.cookie), (p: string) => put(p, {}, cat.cookie), (p: string) => del(p, cat.cookie)]) {
    const real = await read(call(path(m1)));
    expect(real).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(await read(call(path(m1).replace(roomId, uuid())))).toEqual(real);
  }
  expect((await get(path())).status).toBe(401);
});

it('bad input is 400', async () => {
  const { ann, say, path } = await friends();
  const m1 = await say('1');
  const raw = (body: string) => SELF.fetch(`${ORIGIN}${path(m1)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: ann.cookie }, body });
  expect((await raw('{')).status).toBe(400);
  expect((await raw('null')).status).toBe(400);
  expect((await put(path(m1), { replace: 5 }, ann.cookie)).status).toBe(400);
  expect((await put(path(m1), { replace: 'x'.repeat(65) }, ann.cookie)).status).toBe(400);
  expect((await put(path('x'.repeat(65)), {}, ann.cookie)).status).toBe(400);
  expect((await del(path('x'.repeat(65)), ann.cookie)).status).toBe(400);
  expect((await put(path(uuid()), {}, ann.cookie)).status).toBe(404);
  expect(idsIn((await read(get(path(), ann.cookie))).body)).toEqual([]);
});

it.each([
  ['unfriending', (f: Awaited<ReturnType<typeof friends>>) => del(`/api/friends/${f.bo.user.id}`, f.ann.cookie)],
  ['blocking', (f: Awaited<ReturnType<typeof friends>>) => post(`/api/friends/${f.bo.user.id}/block`, {}, f.ann.cookie)],
])('after %s the pins can be read and not changed, on both sides', async (_, close) => {
  const f = await friends();
  const [m1, m2] = [await f.say('1'), await f.say('2')];
  await put(f.path(m1), {}, f.ann.cookie);
  expect((await close(f)).ok).toBe(true);
  for (const { cookie } of [f.ann, f.bo]) {
    expect((await put(f.path(m2), {}, cookie)).status).toBe(403);
    expect((await del(f.path(m1), cookie)).status).toBe(403);
    expect(idsIn((await read(get(f.path(), cookie))).body)).toEqual([m1]);
  }
});

it('both devices get one room.pins frame, and no activity', async () => {
  const { ann, bo, say, path } = await friends();
  const m1 = await say('1');
  const sockets = [await openSocket(ann.cookie), await openSocket(bo.cookie)];
  await put(path(m1), {}, ann.cookie);
  await say('after');
  for (const s of sockets) {
    const kinds: string[] = [];
    while (!kinds.includes('message.created')) kinds.push(...(await framesOf(s)));
    expect(kinds).toEqual(['room.pins', 'message.created']);
    s.ws.close();
  }
});
/** The kinds in the next frame that says something about a room or the activity list. */
async function framesOf(s: TestSocket): Promise<string[]> {
  for (;;) {
    const m = await s.next();
    if (m.t === 'events') return m.events.map((e) => e.kind);
    if (m.t.startsWith('activity')) return [m.t];
  }
}

it('deleting the account leaves its pins readable to the friend, who can not change them', async () => {
  const { ann, bo, say, path } = await friends();
  const [m1, m2] = [await say('1'), await say('2')];
  await put(path(m1), {}, ann.cookie);
  const admin = await signup('Admin');
  await env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(admin.user.id).run();
  expect((await del(`/api/admin/users/${ann.user.id}`, admin.cookie)).status).toBe(204);
  expect((await read(get(path(), bo.cookie))).body).toMatchObject({ pins: [{ messageId: m1, by: ann.user.id }], messages: [{ text: '1' }] });
  expect((await put(path(m2), {}, bo.cookie)).status).toBe(403);
  expect((await del(path(m1), bo.cookie)).status).toBe(403);
});
