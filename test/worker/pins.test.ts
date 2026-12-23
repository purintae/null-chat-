import { env, runInDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';
import type { RoomEvent } from '../../src/shared/protocol';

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
