import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { CLOSE_POLICY, SILENT, type Message } from '../../src/shared/protocol';
import { befriend, nextEvents, PNG, upload } from './files-helpers';
import { openSocket, post, signup, type TestSocket } from './helpers';
import { capture, decrypt, hubOf, newSub, subscribe } from './push-helpers';

const room = (id: string) => env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(id));
const badges = (u: Parameters<typeof hubOf>[0]) =>
  runInDurableObject(hubOf(u), (_i, state) => state.storage.sql.exec('SELECT unread FROM room_badge').toArray());
/** Long enough for an unwanted push to show up. */
const quiet = () => new Promise((r) => setTimeout(r, 100));

async function setup() {
  const alice = await signup('Alice');
  const bob = await signup('Bob');
  const roomId = await befriend(alice, bob);
  const sub = await newSub();
  await subscribe(bob.cookie, sub);
  const sent = await capture(bob);
  const sock = await openSocket(alice.cookie);
  /** Sends over the socket and waits for the answer. */
  const say = async (body: Record<string, unknown>, s: TestSocket = sock) => {
    const id = (body.id as string | undefined) ?? crypto.randomUUID();
    s.ws.send(JSON.stringify({ t: 'send', roomId, text: 'hi', ...body, id }));
    for (;;) {
      const m = await s.next();
      if (m.t === 'ack') return { id, seq: m.seq };
      if (m.t === 'nack') throw new Error(`nack: ${m.reason}`);
    }
  };
  return { alice, bob, roomId, sub, sent, sock, say };
}

/** The message of the next `message.created` a socket receives. */
async function created(s: TestSocket): Promise<Message> {
  for (;;) {
    const e = (await nextEvents(s)).events[0]!;
    if (e.kind === 'message.created') return e.message;
  }
}

describe('silent messages', () => {
  it('a silent message carries the flag to both people', async () => {
    const t = await setup();
    const other = await openSocket(t.bob.cookie);
    const id = crypto.randomUUID();
    t.sock.ws.send(JSON.stringify({ t: 'send', roomId: t.roomId, id, text: 'hi', silent: true }));
    for (const s of [t.sock, other]) expect((await created(s)).flags).toBe(SILENT);
    t.sock.ws.close();
    other.ws.close();
  });

  it("a silent message pushes nothing, and counts in the next push's badge", async () => {
    const t = await setup();
    await t.say({ silent: true });
    await vi.waitFor(async () => expect(await badges(t.bob)).toEqual([{ unread: 1 }]));
    await quiet();
    expect(t.sent).toHaveLength(0);
    await t.say({});
    await vi.waitFor(() => expect(t.sent).toHaveLength(1));
    expect((await decrypt(t.sent[0]!.body, t.sub)).app_badge).toBe(2);
    t.sock.ws.close();
  });

  it('a silent message with files and a reply is silent too', async () => {
    const t = await setup();
    const parent = await t.say({ silent: true });
    const file = await upload(t.alice, t.roomId, PNG());
    const { id } = await t.say({ text: '', attachmentIds: [file], replyToId: parent.id, silent: true });
    await vi.waitFor(async () => expect(await badges(t.bob)).toEqual([{ unread: 2 }]));
    await quiet();
    expect(t.sent).toHaveLength(0);
    const stored = (await room(t.roomId).history(t.bob.user.id, { limit: 1 }))![0]!;
    expect(stored).toMatchObject({ id, flags: SILENT, replyToId: parent.id });
    expect(stored.attachments).toHaveLength(1);
    t.sock.ws.close();
  });

  it('a retry with the same id keeps the first answer', async () => {
    const t = await setup();
    const first = await t.say({ silent: true });
    const again = await t.say({ id: first.id });
    expect(again.seq).toBe(first.seq);
    const stored = (await room(t.roomId).history(t.alice.user.id, { limit: 10 }))!;
    expect(stored.map((m) => m.flags)).toEqual([SILENT]);
    t.sock.ws.close();
  });

  it('forwarding a silent message is an ordinary send', async () => {
    const t = await setup();
    const carol = await signup('Carol');
    const dest = await befriend(t.alice, carol);
    const sub = await newSub();
    await subscribe(carol.cookie, sub);
    const toCarol = await capture(carol);
    const { id } = await t.say({ text: 'original', silent: true });
    const start = await post(`/api/rooms/${t.roomId}/forward`, { messageId: id, editedAt: null, text: 'original', note: '' }, t.alice.cookie);
    const { token } = await start.json<{ token: string }>();
    const res = await post(`/api/forward/${token}/${dest}`, {}, t.alice.cookie);
    expect(await res.json()).toEqual({ status: 'sent' });
    await vi.waitFor(() => expect(toCarol).toHaveLength(1));
    const stored = (await room(dest).history(carol.user.id, { limit: 1 }))![0]!;
    expect(stored.flags & SILENT).toBe(0);
    t.sock.ws.close();
  });

  it('silent must be a boolean', async () => {
    const t = await setup();
    t.sock.ws.send(JSON.stringify({ t: 'send', roomId: t.roomId, id: crypto.randomUUID(), text: 'hi', silent: 'yes' }));
    expect((await t.sock.closed).code).toBe(CLOSE_POLICY);
  });
});
