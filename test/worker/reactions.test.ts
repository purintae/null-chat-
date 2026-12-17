import { env, runInDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { get, openSocket, post, signup } from './helpers';
import type { RoomSummary } from '../../src/shared/protocol';
import { validEmoji } from '../../src/worker/do/reactions';

it('validates a single Unicode emoji including composite sequences', () => {
  for (const value of ['❤️', '🙏', '🏳️‍🌈', '🇹🇭', '👩🏽‍💻', '1️⃣']) expect(validEmoji(value)).toBe(true);
  for (const value of ['❤️🔥', '', '<b>', '123', 'hello', null]) expect(validEmoji(value)).toBe(false);
});

async function fixture() {
  const roomId = crypto.randomUUID();
  const id = crypto.randomUUID();
  const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const owner = env.USER_HUB.get(env.USER_HUB.idFromName(a));
  await room.init(roomId, [a,b].map(userId => ({userId, role: 'member'})));
  await room.send(a, { id, text: 'hello' });
  const react = (emoji: string, active = true, who: string = b) => room.reaction(who, id, {emoji, active});
  return { owner, a, b, room, react, id };
}

it('persists multiple emoji, deduplicates requests, never creates chat unread or self activity', async () => {
  const {room, a, b, react, owner, id} = await fixture();
  await react('👍', true, a);
  expect((await owner.activityPage(null, 30)).rows).toHaveLength(0);
  await react('👍');
  await react('👍');
  await react('❤️');
  await room.edit(a, id, 'edited');
  const state = (await room.history(b, {}))[0]!.reactions!;
  expect(state.items.map(r => r.emoji)).toEqual(['👍','👍','❤️']);
  expect(state.version).toBe(4);
  expect((await room.summary(a))?.unread).toBe(0);
  expect((await room.summary(b))?.unread).toBe(1);
  expect(await room.eventsSince(b, 1)).toMatchObject({ events: [
    {kind:'message.reaction'}, {kind:'message.reaction'}, {kind:'message.reaction'}, {kind:'message.edited'},
  ]});
  await expect.poll(async () => (await owner.activityPage(null, 30)).rows[0]?.data.reactions?.length).toBe(2);
  const before = await owner.activityPage(null, 30);
  expect(before.unseen).toBe(1);
  await owner.activityMarkSeen(before.rows[0]!.createdAt);
  await react('🔥');
  await expect.poll(async () => (await owner.activityPage(null, 30)).rows.length).toBe(2);
  await react('👍', false);
  await expect.poll(async () => (await owner.activityPage(null, 30)).rows.at(-1)?.data.reactions?.length).toBe(1);
  expect((await owner.activityPage(null, 30)).unseen).toBe(1);
  await react('🔥', false);
  await expect.poll(async () => (await owner.activityPage(null, 30)).unseen).toBe(0);
  await room.unsend(a, id);
  await expect.poll(async () => (await owner.activityPage(null, 30)).rows.length).toBe(0);
  expect((await room.history(a, {}))[0]?.reactions).toBeUndefined();
  expect(JSON.stringify(await room.eventsSince(b, 0))).not.toContain('👍');
  expect((await react('👍')).ok).toBe(false);
});

it('guards membership, actor, closed rooms and malformed emoji', async () => {
  const {room, b, id, react} = await fixture();
  expect((await react('👍',true,'outsider')).ok).toBe(false);
  expect((await room.reaction('outsider',id)).ok).toBe(false);
  expect((await react('hi')).ok).toBe(false);
  await react('👍');
  await room.setCanSend(b, false);
  expect((await react('👍', false)).ok).toBe(false);
  expect((await react('🔥')).ok).toBe(false);
  expect(await room.reaction(b,id)).toMatchObject({ok:true,state:{items:[{emoji:'👍'}]}});
});

it('shares activity visibility across sockets and never double counts a redelivered cursor', async () => {
  const u = await signup('Viewer');
  const hub = env.USER_HUB.get(env.USER_HUB.idFromName(u.user.id));
  const one = await openSocket(u.cookie);
  const two = await openSocket(u.cookie);
  let visibleCount = 0;
  const view = async (s: typeof one, visible: boolean) => {
    s.ws.send(JSON.stringify({t:'activity.view', visible}));
    visibleCount += visible ? 1 : -1;
    await expect.poll(() => runInDurableObject(hub, (_, state) =>
      state.getWebSockets().filter(ws => ws.deserializeAttachment()?.activitySince !== undefined).length,
    )).toBe(visibleCount);
  };
  const add = (cursor: number, emoji: string) => hub.receiveReaction({roomId:'r',messageId:'m',cursor,
    change:{active:true,at:Date.now(),actor:'friend',emoji}});
  await view(one, true);
  await add(1,'👍');
  await view(two, true);
  await view(one, false);
  await add(2,'❤️');
  await add(2,'❤️');
  expect(await hub.activityPage(null, 30)).toMatchObject({unseen:0,rows:[{data:{reactions:[{emoji:'👍'},{emoji:'❤️'}]}}]});
  await view(two, false);
  await add(3,'🔥');
  expect((await hub.activityPage(null, 30)).unseen).toBe(1);
  expect((await hub.activityPage(null, 30)).rows).toHaveLength(2);
  one.ws.close();
  two.ws.close();
});

it('authorizes the HTTP endpoint and binds the actor to the session', async () => {
  const a = await signup('Sender');
  const b = await signup('Friend');
  const c = await signup('Other');
  await post('/api/friends/requests',{username:b.user.username},a.cookie);
  await post(`/api/friends/${a.user.id}/accept`,{},b.cookie);
  const [summary] = await (await get('/api/rooms',a.cookie)).json() as RoomSummary[];
  const id = crypto.randomUUID();
  const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(summary!.id));
  await room.send(a.user.id,{id,text:'test'});
  const path = `/api/rooms/${summary!.id}/messages/${id}/reactions`;
  expect((await get(path,c.cookie)).status).toBe(404);
  expect((await post(path,{emoji:'👍',active:true,actor:a.user.id},b.cookie)).status).toBe(200);
  expect(await (await get(path,a.cookie)).json()).toMatchObject({items:[{userId:b.user.id,emoji:'👍'}]});
});
