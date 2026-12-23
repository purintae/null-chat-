import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import type { Message, RoomEvent } from '../../src/shared/protocol';
import { createSession, sha256Hex } from '../../src/worker/auth/session';
import type { UserHub } from '../../src/worker/do/userhub';
import type { PushPayload } from '../../src/worker/push/payload';
import { del, get, openSocket, ORIGIN, post, signup } from './helpers';

type U = Awaited<ReturnType<typeof signup>>;

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const utf8 = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;

interface TestSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  priv: CryptoKey;
  authBytes: Bytes;
  pub: Bytes;
}

let counter = 0;
/** A subscription as a browser would make it: a real P-256 key pair and a 16 byte auth secret. */
async function newSub(host = 'fcm.googleapis.com'): Promise<TestSub> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const authBytes = crypto.getRandomValues(new Uint8Array(16));
  return {
    endpoint: `https://${host}/send/${++counter}`,
    keys: { p256dh: b64url(pub), auth: b64url(authBytes) },
    priv: pair.privateKey,
    authBytes,
    pub,
  };
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, len: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

/** RFC 8291 decryption, to read what the push service would hand the service worker. */
async function decrypt(body: Uint8Array, sub: TestSub): Promise<PushPayload> {
  const salt = body.slice(0, 16);
  const asPublic = body.slice(21, 21 + body[20]!);
  const cipher = body.slice(21 + body[20]!);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, sub.priv, 256));
  const info = new Uint8Array([...utf8.encode('WebPush: info\0'), ...sub.pub, ...asPublic]);
  const ikm = await hkdf(sub.authBytes, secret, info, 32);
  const cek = await hkdf(salt, ikm, utf8.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, cipher));
  let end = plain.length;
  while (end > 0 && plain[end - 1] === 0) end--;
  return JSON.parse(new TextDecoder().decode(plain.slice(0, end - 1))) as PushPayload;
}

const hubOf = (u: U | string) => env.USER_HUB.get(env.USER_HUB.idFromName(typeof u === 'string' ? u : u.user.id));

const send = (method: string, path: string, body: unknown, cookie?: string): Promise<Response> =>
  SELF.fetch(`${ORIGIN}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const subscribe = (cookie: string, s: TestSub) => send('PUT', '/api/push/subscription', { endpoint: s.endpoint, keys: s.keys }, cookie);

/** Replaces the hub's transport: records every request and answers with `respond(request)`. */
interface Sent {
  url: string;
  auth: string | null;
  body: Uint8Array;
}
async function capture(u: U | string, respond: (r: Sent) => number = () => 201): Promise<Sent[]> {
  const sent: Sent[] = [];
  await runInDurableObject(hubOf(u), (inst: UserHub) => {
    inst.pushTransport = async (r) => {
      // The body belongs to the hub's context: read it here, not from the test.
      const one = { url: r.url, auth: r.headers.get('Authorization'), body: new Uint8Array(await r.arrayBuffer()) };
      sent.push(one);
      return new Response(null, { status: respond(one) });
    };
  });
  return sent;
}

interface SubRow {
  endpoint: string;
  session_id: string;
  fails: number;
}
const subRows = (u: U | string): Promise<SubRow[]> =>
  runInDurableObject(hubOf(u), (_i, state) =>
    state.storage.sql.exec<SubRow & Record<string, SqlStorageValue>>('SELECT endpoint, session_id, fails FROM push_subs ORDER BY endpoint').toArray(),
  );

async function befriend(a: U, b: U): Promise<string> {
  await post('/api/friends/requests', { username: b.user.username }, a.cookie);
  await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
  const row = await env.DB.prepare(
    'SELECT room_id FROM room_members WHERE user_id = ? AND room_id IN (SELECT room_id FROM room_members WHERE user_id = ?)',
  )
    .bind(a.user.id, b.user.id)
    .first<{ room_id: string }>();
  return row!.room_id;
}

const sidOf = (cookie: string) => sha256Hex(cookie.split('=')[1]!);

async function secondDevice(u: U): Promise<{ cookie: string; sessionId: string }> {
  const { token, sessionId } = await createSession(env, u.user.id, 'Android · Chrome');
  return { cookie: `nc_session=${token}`, sessionId };
}

const created = (roomId: string, senderId: string, text: string, seq = 1): RoomEvent => ({
  cursor: seq,
  kind: 'message.created',
  message: {
    id: crypto.randomUUID(),
    roomId,
    seq,
    senderId,
    type: 'text',
    text,
    entities: [],
    attachmentIds: [], attachments: [],
    replyToId: null,
    forwardedFrom: null,
    threadId: null,
    flags: 0,
    linkPreview: null,
    createdAt: Date.now(),
    editedAt: null,
    deletedAt: null,
  } satisfies Message,
});

describe('push http api', () => {
  it('needs a session, and serves the public key', async () => {
    expect((await get('/api/push/config')).status).toBe(401);
    expect((await send('PUT', '/api/push/subscription', {})).status).toBe(401);
    const a = await signup('Alice');
    const res = await get('/api/push/config', a.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ publicKey: env.VAPID_PUBLIC_KEY });
  });

  it.each([
    'https://127.0.0.1/x',
    'https://evilpush.apple.com.attacker.io/x',
    'https://xpush.apple.com/x',
    'http://fcm.googleapis.com/x',
  ])('rejects an endpoint outside the push-service allowlist (%s → 400)', async (endpoint) => {
    const a = await signup('Alice');
    const s = await newSub();
    expect((await send('PUT', '/api/push/subscription', { endpoint, keys: s.keys }, a.cookie)).status).toBe(400);
    expect(await subRows(a)).toEqual([]);
  });

  it('rejects malformed bodies and keys', async () => {
    const a = await signup('Alice');
    const s = await newSub();
    const put = (b: unknown) => send('PUT', '/api/push/subscription', b, a.cookie);
    expect((await put({})).status).toBe(400);
    expect((await put({ endpoint: s.endpoint })).status).toBe(400);
    expect((await put({ endpoint: s.endpoint, keys: { p256dh: 'AAAA', auth: s.keys.auth } })).status).toBe(400);
    expect((await put({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: 'AAAA' } })).status).toBe(400);
    expect((await put({ endpoint: s.endpoint, keys: { p256dh: '***', auth: s.keys.auth } })).status).toBe(400);
    expect((await put({ endpoint: 5, keys: s.keys })).status).toBe(400);
    expect((await send('DELETE', '/api/push/subscription', {}, a.cookie)).status).toBe(400);
  });

  it('stores a subscription, replaces it for the same session, and unsubscribes', async () => {
    const a = await signup('Alice');
    const s1 = await newSub();
    const s2 = await newSub();
    expect((await subscribe(a.cookie, s1)).status).toBe(204);
    expect((await subscribe(a.cookie, s1)).status).toBe(204); // idempotent
    expect((await subRows(a)).map((r) => r.endpoint)).toEqual([s1.endpoint]);
    // R22: a session holds at most one subscription.
    expect((await subscribe(a.cookie, s2)).status).toBe(204);
    expect((await subRows(a)).map((r) => r.endpoint)).toEqual([s2.endpoint]);
    expect((await send('DELETE', '/api/push/subscription', { endpoint: s2.endpoint }, a.cookie)).status).toBe(204);
    expect(await subRows(a)).toEqual([]);
  });

  it('an endpoint that arrives under a new session is rebound to it', async () => {
    const a = await signup('Alice');
    const d2 = await secondDevice(a);
    const s = await newSub();
    await subscribe(a.cookie, s);
    await subscribe(d2.cookie, s);
    expect(await subRows(a)).toEqual([{ endpoint: s.endpoint, session_id: d2.sessionId, fails: 0 }]);
  });

  it("another user's hub never sees my subscription", async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await subscribe(a.cookie, await newSub());
    expect(await subRows(b)).toEqual([]);
  });
});

describe('message pushes', () => {
  it('a message from a friend pushes once per off-screen device with tag=roomId and app_badge', async () => {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const roomId = await befriend(alice, bob);
    const d2 = await secondDevice(bob);
    const s1 = await newSub();
    const s2 = await newSub('updates.push.services.mozilla.com');
    await subscribe(bob.cookie, s1);
    await subscribe(d2.cookie, s2);
    const sent = await capture(bob);

    const sock = await openSocket(alice.cookie);
    sock.ws.send(JSON.stringify({ t: 'send', roomId, id: crypto.randomUUID(), text: 'hello bob' }));
    await vi.waitFor(() => expect(sent).toHaveLength(2));

    const byUrl = new Map(sent.map((r) => [r.url, r]));
    for (const s of [s1, s2]) {
      const req = byUrl.get(s.endpoint)!;
      expect(req.auth).toMatch(/^vapid t=/);
      const p = await decrypt(req.body, s);
      expect(p).toEqual({
        web_push: 8030,
        notification: { title: 'Alice', body: 'hello bob', navigate: `/r/${roomId}`, tag: roomId },
        app_badge: 1,
        data: { kind: 'message.created', roomId, messageId: expect.any(String) },
      });
    }
    sock.ws.close();
  });

  it('no push when a device has that room on screen, but one is sent once it goes stale or hidden', async () => {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const roomId = await befriend(alice, bob);
    const d2 = await secondDevice(bob);
    await subscribe(bob.cookie, await newSub());
    await subscribe(d2.cookie, await newSub());
    const sent = await capture(bob);

    const sock = await openSocket(d2.cookie);
    sock.ws.send(JSON.stringify({ t: 'presence', visible: true, roomId }));
    await vi.waitFor(async () => {
      const states = await runInDurableObject(hubOf(bob), (_i, state) =>
        state.getWebSockets().map((ws) => ws.deserializeAttachment() as { visible: boolean; roomId: string | null }),
      );
      expect(states).toEqual([expect.objectContaining({ visible: true, roomId })]);
    });
    await hubOf(bob).onRoomEvent(roomId, created(roomId, alice.user.id, 'one'), 1);
    expect(sent).toHaveLength(0);

    sock.ws.send(JSON.stringify({ t: 'presence', visible: false, roomId }));
    await vi.waitFor(async () => {
      const states = await runInDurableObject(hubOf(bob), (_i, state) =>
        state.getWebSockets().map((ws) => ws.deserializeAttachment() as { visible: boolean }),
      );
      expect(states).toEqual([expect.objectContaining({ visible: false })]);
    });
    await hubOf(bob).onRoomEvent(roomId, created(roomId, alice.user.id, 'two', 2), 2);
    expect(sent).toHaveLength(2);
    sock.ws.close();
  });

  it('an on-screen device on another room is not pushed, but the other devices are', async () => {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const roomId = await befriend(alice, bob);
    const d2 = await secondDevice(bob);
    const s1 = await newSub();
    await subscribe(bob.cookie, s1);
    await subscribe(d2.cookie, await newSub());
    const sent = await capture(bob);
    const sock = await openSocket(d2.cookie);
    sock.ws.send(JSON.stringify({ t: 'presence', visible: true, roomId: 'some-other-room' }));
    await vi.waitFor(async () => {
      const states = await runInDurableObject(hubOf(bob), (_i, state) =>
        state.getWebSockets().map((ws) => ws.deserializeAttachment() as { visible: boolean }),
      );
      expect(states[0]!.visible).toBe(true);
    });
    await hubOf(bob).onRoomEvent(roomId, created(roomId, alice.user.id, 'hi'), 1);
    expect(sent.map((r) => r.url)).toEqual([s1.endpoint]);
    sock.ws.close();
  });

  it('a room with notify=none sends no push and is left out of app_badge', async () => {
    const alice = await signup('Alice');
    const carol = await signup('Carol');
    const bob = await signup('Bob');
    const roomA = await befriend(alice, bob);
    const roomC = await befriend(carol, bob);
    const s = await newSub();
    await subscribe(bob.cookie, s);
    const sent = await capture(bob);

    await env.DB.prepare('UPDATE room_members SET notify = ? WHERE room_id = ? AND user_id = ?').bind('none', roomA, bob.user.id).run();
    await hubOf(bob).onRoomEvent(roomA, created(roomA, alice.user.id, 'muted'), 5);
    expect(sent).toHaveLength(0);

    await hubOf(bob).onRoomEvent(roomC, created(roomC, carol.user.id, 'loud'), 2);
    expect(sent).toHaveLength(1);
    const p = await decrypt(sent[0]!.body, s);
    expect(p.app_badge).toBe(2); // the muted room's 5 do not count
    expect(p.notification.title).toBe('Carol');
  });

  it('app_badge is the sum over rooms with notify=all', async () => {
    const alice = await signup('Alice');
    const carol = await signup('Carol');
    const bob = await signup('Bob');
    const roomA = await befriend(alice, bob);
    const roomC = await befriend(carol, bob);
    const s = await newSub();
    await subscribe(bob.cookie, s);
    const sent = await capture(bob);
    await hubOf(bob).onRoomEvent(roomA, created(roomA, alice.user.id, 'a'), 3);
    await hubOf(bob).onRoomEvent(roomC, created(roomC, carol.user.id, 'c'), 4);
    const last = await decrypt(sent[1]!.body, s);
    expect(last.app_badge).toBe(7);
  });

  it('only a new message of someone else pushes: not my own, not an edit, delete or read', async () => {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const roomId = await befriend(alice, bob);
    await subscribe(bob.cookie, await newSub());
    const sent = await capture(bob);
    const hub = hubOf(bob);
    await hub.onRoomEvent(roomId, created(roomId, bob.user.id, 'mine'), 0);
    await hub.onRoomEvent(roomId, { cursor: 2, kind: 'message.deleted', id: 'x', deletedAt: 1 }, 0);
    await hub.onRoomEvent(roomId, { cursor: 3, kind: 'member.read', userId: bob.user.id, seq: 1 }, 0);
    expect(sent).toHaveLength(0);
  });

  it('pinning and unpinning a message pushes nothing; the next message still does', async () => {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const roomId = await befriend(alice, bob);
    await subscribe(bob.cookie, await newSub());
    const sent = await capture(bob);
    const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
    const say = async (text: string) => {
      const id = crypto.randomUUID();
      await room.send(alice.user.id, { id, text });
      return id;
    };
    const id = await say('one');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect((await send('PUT', `/api/rooms/${roomId}/pins/${id}`, {}, alice.cookie)).status).toBe(200);
    expect((await send('DELETE', `/api/rooms/${roomId}/pins/${id}`, undefined, alice.cookie)).status).toBe(200);
    // Deliveries to the hub are in order: once this message has pushed, the pins before it would have too.
    await say('two');
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(2);
  });

  it('the event still reaches the sockets, and room_badge is kept, with no subscriptions at all', async () => {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const roomId = await befriend(alice, bob);
    const sock = await openSocket(bob.cookie);
    const ev = created(roomId, alice.user.id, 'hi');
    await hubOf(bob).onRoomEvent(roomId, ev, 3);
    expect(await sock.next()).toEqual({ t: 'events', roomId, events: [ev] });
    const rows = await runInDurableObject(hubOf(bob), (_i, state) =>
      state.storage.sql.exec('SELECT room_id, unread FROM room_badge').toArray(),
    );
    expect(rows).toEqual([{ room_id: roomId, unread: 3 }]);
    sock.ws.close();
  });

  it('a late, older event does not overwrite a newer unread in room_badge', async () => {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const roomId = await befriend(alice, bob);
    const badge = () =>
      runInDurableObject(hubOf(bob), (_i, state) => state.storage.sql.exec('SELECT unread, cursor FROM room_badge').toArray());
    await hubOf(bob).onRoomEvent(roomId, created(roomId, alice.user.id, 'new', 5), 4);
    await hubOf(bob).onRoomEvent(roomId, created(roomId, alice.user.id, 'old', 3), 2); // arrives late
    expect(await badge()).toEqual([{ unread: 4, cursor: 5 }]);
    await hubOf(bob).onRoomEvent(roomId, { cursor: 6, kind: 'member.read', userId: bob.user.id, seq: 5 }, 0);
    expect(await badge()).toEqual([{ unread: 0, cursor: 6 }]);
  });

  it('a push failure never throws out of onRoomEvent', async () => {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const roomId = await befriend(alice, bob);
    await subscribe(bob.cookie, await newSub());
    await runInDurableObject(hubOf(bob), (inst: UserHub) => {
      inst.pushTransport = () => Promise.reject(new Error('network down'));
    });
    await expect(hubOf(bob).onRoomEvent(roomId, created(roomId, alice.user.id, 'hi'), 1)).resolves.toBeUndefined();
  });
});

describe('push service results', () => {
  async function setup() {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const roomId = await befriend(alice, bob);
    const d2 = await secondDevice(bob);
    const s1 = await newSub();
    const s2 = await newSub();
    await subscribe(bob.cookie, s1);
    await subscribe(d2.cookie, s2);
    return { alice, bob, roomId, s1, s2, sid1: await sidOf(bob.cookie), sid2: d2.sessionId };
  }

  it.each([404, 410])('%i from the push service deletes that subscription only', async (status) => {
    const { alice, bob, roomId, s1, s2 } = await setup();
    const sent = await capture(bob, (r) => (r.url === s1.endpoint ? status : 201));
    await hubOf(bob).onRoomEvent(roomId, created(roomId, alice.user.id, 'hi'), 1);
    expect(sent).toHaveLength(2);
    expect((await subRows(bob)).map((r) => r.endpoint)).toEqual([s2.endpoint]);
  });

  it('429 and 5xx count a failure, and the subscription goes at the 10th; a success resets it', async () => {
    const { bob, s1, sid1 } = await setup();
    let status = 503;
    await capture(bob, () => status);
    for (let i = 1; i <= 3; i++) await hubOf(bob).pushTest(sid1);
    expect((await subRows(bob)).find((r) => r.endpoint === s1.endpoint)!.fails).toBe(3);
    status = 201;
    await hubOf(bob).pushTest(sid1);
    expect((await subRows(bob)).find((r) => r.endpoint === s1.endpoint)!.fails).toBe(0);
    status = 429;
    for (let i = 1; i <= 9; i++) await hubOf(bob).pushTest(sid1);
    expect((await subRows(bob)).find((r) => r.endpoint === s1.endpoint)!.fails).toBe(9);
    await hubOf(bob).pushTest(sid1);
    expect((await subRows(bob)).map((r) => r.endpoint)).not.toContain(s1.endpoint);
  });

  it('another status (400) or a network error keeps the subscription and does not count', async () => {
    const { bob, s1, sid1 } = await setup();
    await capture(bob, () => 400);
    await hubOf(bob).pushTest(sid1);
    await runInDurableObject(hubOf(bob), (inst: UserHub) => {
      inst.pushTransport = () => Promise.reject(new Error('boom'));
    });
    await hubOf(bob).pushTest(sid1);
    expect((await subRows(bob)).find((r) => r.endpoint === s1.endpoint)!.fails).toBe(0);
  });

  it('a stored malformed key is logged without the key and does not stop the other endpoints', async () => {
    const { alice, bob, roomId, s2 } = await setup();
    const sent = await capture(bob);
    await runInDurableObject(hubOf(bob), (_i, state) => {
      state.storage.sql.exec("UPDATE push_subs SET p256dh = 'SECRET-NOT-A-KEY' WHERE endpoint != ?", s2.endpoint);
    });
    const logged: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(' ')));
    const warn = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(' ')));
    try {
      await hubOf(bob).onRoomEvent(roomId, created(roomId, alice.user.id, 'hi'), 1);
    } finally {
      spy.mockRestore();
      warn.mockRestore();
    }
    expect(sent.map((r) => r.url)).toEqual([s2.endpoint]);
    expect(logged.join('\n')).not.toContain('SECRET-NOT-A-KEY');
    expect(logged.join('\n')).not.toContain(s2.keys.p256dh);
  });
});

describe('revoking a session', () => {
  it('revoking a session deletes its subscriptions', async () => {
    const a = await signup('Alice');
    const d2 = await secondDevice(a);
    const s1 = await newSub();
    const s2 = await newSub();
    await subscribe(a.cookie, s1);
    await subscribe(d2.cookie, s2);
    expect((await del(`/api/sessions/${d2.sessionId}`, a.cookie)).status).toBe(204);
    expect((await subRows(a)).map((r) => r.endpoint)).toEqual([s1.endpoint]);
  });

  it('logging out deletes that session’s subscription', async () => {
    const a = await signup('Alice');
    await subscribe(a.cookie, await newSub());
    expect((await post('/api/logout', {}, a.cookie)).status).toBe(200);
    expect(await subRows(a)).toEqual([]);
  });

  it('disabling the account deletes every subscription, and a revoked session cannot subscribe again', async () => {
    const a = await signup('Alice');
    const d2 = await secondDevice(a);
    await subscribe(a.cookie, await newSub());
    await subscribe(d2.cookie, await newSub());
    await hubOf(a).kickAll();
    expect(await subRows(a)).toEqual([]);
    const refused = await runInDurableObject(hubOf(a), (inst: UserHub) =>
      inst.pushSubscribe(d2.sessionId, { endpoint: 'https://fcm.googleapis.com/x', p256dh: 'x', auth: 'y' }),
    );
    expect(refused).toBe(false);
    expect(await subRows(a)).toEqual([]);
  });
});

describe('activity pushes', () => {
  async function setup() {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const d2 = await secondDevice(bob);
    const s1 = await newSub();
    const s2 = await newSub();
    await subscribe(bob.cookie, s1);
    await subscribe(d2.cookie, s2);
    const sent = await capture(bob);
    return { alice, bob, d2, s1, s2, sent };
  }
  /** Adds a row and waits for its push, which the hub sends after returning. */
  const add = async (hub: ReturnType<typeof hubOf>, input: Parameters<UserHub['activityAdd']>[0]) => {
    const r = await hub.activityAdd(input);
    await hub.pushIdle();
    return r;
  };
  const payloads = (sent: Sent[], s: TestSub) =>
    Promise.all(sent.filter((r) => r.url === s.endpoint).map((r) => decrypt(r.body, s)));

  it('friend.request, friend.accepted, login.request and admin.storage rows push; login.new does not', async () => {
    const { alice, bob, s1, sent } = await setup();
    const hub = hubOf(bob);
    await add(hub, { kind: 'friend.request', actorUserId: alice.user.id, refId: alice.user.id });
    await add(hub, { kind: 'friend.accepted', actorUserId: alice.user.id, refId: alice.user.id });
    await add(hub, { kind: 'login.request', actorUserId: null, refId: 'req-1', data: { deviceLabel: 'iPhone · Safari' } });
    await add(hub, { kind: 'admin.storage', actorUserId: null, refId: null });
    await add(hub, { kind: 'login.new', actorUserId: null, refId: 'sess-1', data: { deviceLabel: 'iPad' } });
    const ps = await payloads(sent, s1);
    expect(ps.map((p) => p.notification.title)).toEqual([
      'Alice ขอเป็นเพื่อน',
      'Alice รับคำขอเป็นเพื่อนแล้ว',
      'iPhone · Safari ขอเข้าบัญชีของคุณ',
      'พื้นที่ไฟล์ใช้ไป 8 GB แล้ว',
    ]);
    expect(ps.map((p) => p.notification.navigate)).toEqual(['/activity', '/activity', '/activity', '/more/admin']);
    expect(ps[2]!.notification.tag).toBe('login');
    expect(sent).toHaveLength(8); // four rows, two devices
  });

  it('a repeated friend.request (the open row moves forward) pushes again', async () => {
    const { alice, bob, sent } = await setup();
    const hub = hubOf(bob);
    const first = await add(hub, { kind: 'friend.request', actorUserId: alice.user.id, refId: alice.user.id });
    const again = await add(hub, { kind: 'friend.request', actorUserId: alice.user.id, refId: alice.user.id });
    expect(again).toBe(first);
    expect(sent).toHaveLength(4);
  });

  it('a repeated login.request is not news and does not push', async () => {
    const { bob, sent } = await setup();
    const hub = hubOf(bob);
    await add(hub, { kind: 'login.request', actorUserId: null, refId: 'req-1', data: { deviceLabel: 'iPad' } });
    expect(await add(hub, { kind: 'login.request', actorUserId: null, refId: 'req-1' })).toBeNull();
    expect(sent).toHaveLength(2);
  });

  it('a row the prune drops at once does not push', async () => {
    const { bob, sent } = await setup();
    const hub = hubOf(bob);
    for (let i = 0; i < 200; i++) await hub.activityAdd({ kind: 'login.new', actorUserId: null, refId: `s${i}`, createdAt: 1_000_000 + i });
    expect(await add(hub, { kind: 'admin.storage', actorUserId: null, refId: null, createdAt: 1 })).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it('skips a session that is on screen, but not the others (a chat-list device has roomId null too)', async () => {
    const { bob, d2, s1, sent } = await setup();
    const sock = await openSocket(d2.cookie);
    sock.ws.send(JSON.stringify({ t: 'presence', visible: true, roomId: null }));
    await vi.waitFor(async () => {
      const states = await runInDurableObject(hubOf(bob), (_i, state) =>
        state.getWebSockets().map((ws) => ws.deserializeAttachment() as { visible: boolean }),
      );
      expect(states[0]!.visible).toBe(true);
    });
    await add(hubOf(bob), { kind: 'admin.storage', actorUserId: null, refId: null });
    expect(sent.map((r) => r.url)).toEqual([s1.endpoint]);
    sock.ws.close();
  });

  it('a push failure does not fail activityAdd', async () => {
    const { bob } = await setup();
    await runInDurableObject(hubOf(bob), (inst: UserHub) => {
      inst.pushTransport = () => Promise.reject(new Error('down'));
    });
    expect(await add(hubOf(bob), { kind: 'admin.storage', actorUserId: null, refId: null })).toEqual(expect.any(String));
  });

  it('a real friend request over HTTP pushes to the receiver', async () => {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const s = await newSub();
    await subscribe(bob.cookie, s);
    const sent = await capture(bob);
    expect((await post('/api/friends/requests', { username: bob.user.username }, alice.cookie)).status).toBe(202);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect((await payloads(sent, s))[0]!.notification.title).toBe('Alice ขอเป็นเพื่อน');
  });
});

describe('POST /api/push/test', () => {
  it('sends to my own session only, even when that device is on screen, and answers 202', async () => {
    const alice = await signup('Alice');
    const bob = await signup('Bob');
    const d2 = await secondDevice(alice);
    const sa = await newSub();
    const sa2 = await newSub();
    const sb = await newSub();
    await subscribe(alice.cookie, sa);
    await subscribe(d2.cookie, sa2);
    await subscribe(bob.cookie, sb);
    const sentA = await capture(alice);
    const sentB = await capture(bob);
    const sock = await openSocket(alice.cookie);
    sock.ws.send(JSON.stringify({ t: 'presence', visible: true, roomId: null }));

    expect((await post('/api/push/test', {}, alice.cookie)).status).toBe(202);
    expect(sentA.map((r) => r.url)).toEqual([sa.endpoint]);
    expect(sentB).toHaveLength(0);
    const p = await decrypt(sentA[0]!.body, sa);
    expect(p.notification).toMatchObject({ title: 'ทดสอบการแจ้งเตือน', body: 'ถ้าเห็นข้อความนี้ แจ้งเตือนใช้ได้แล้ว' });
    expect(p.data.kind).toBe('test');
    sock.ws.close();
  });

  it('is limited to 5 per 10 minutes, and needs a session', async () => {
    expect((await post('/api/push/test', {})).status).toBe(401);
    const a = await signup('Alice');
    for (let i = 0; i < 5; i++) expect((await post('/api/push/test', {}, a.cookie)).status).toBe(202);
    expect((await post('/api/push/test', {}, a.cookie)).status).toBe(429);
  });
});

describe('forward pushes with several devices', () => {
  /** Alice forwards from her room with Bob into her room with Carol; Carol has three devices with a subscription each. */
  async function setup() {
    const [alice, bob, carol] = [await signup('Alice'), await signup('Bob'), await signup('Carol')];
    const source = await befriend(alice, bob);
    const dest = await befriend(alice, carol);
    const devices = [{ cookie: carol.cookie }, await secondDevice(carol), await secondDevice(carol)];
    const subs = await Promise.all(devices.map(() => newSub()));
    for (const [i, d] of devices.entries()) await subscribe(d.cookie, subs[i]!);
    // Alice's other device is subscribed too: her own forward must never reach it.
    await subscribe((await secondDevice(alice)).cookie, await newSub());
    const id = crypto.randomUUID();
    await env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(source)).send(bob.user.id, { id, text: 'original' });
    await hubOf(alice).pushIdle();
    const start = async (note: string) => {
      const res = await post(`/api/rooms/${source}/forward`, { messageId: id, editedAt: null, text: 'original', note }, alice.cookie);
      return (await res.json<{ token: string }>()).token;
    };
    const deliver = (token: string) => post(`/api/forward/${token}/${dest}`, {}, alice.cookie).then((r) => r.json());
    return { alice, carol, dest, devices, subs, start, deliver, toAlice: await capture(alice), toCarol: await capture(carol) };
  }
  /** Long enough for a duplicate push to show up. */
  const quiet = () => new Promise((r) => setTimeout(r, 300));

  it('a forward with a note pushes once per device, with the note as its body, however often it is retried', async () => {
    const t = await setup();
    const token = await t.start('my note');
    expect(await Promise.all([t.deliver(token), t.deliver(token), t.deliver(token)])).toEqual(Array(3).fill({ status: 'sent' }));
    await vi.waitFor(() => expect(t.toCarol).toHaveLength(3));
    expect(await t.deliver(token)).toEqual({ status: 'sent' });
    await quiet();
    expect(t.toCarol.map((r) => r.url).sort()).toEqual(t.subs.map((s) => s.endpoint).sort());
    for (const s of t.subs) {
      const p = await decrypt(t.toCarol.find((r) => r.url === s.endpoint)!.body, s);
      expect(p).toMatchObject({ notification: { title: 'Alice', body: 'my note', tag: t.dest }, app_badge: 2 });
    }
    expect(t.toAlice).toHaveLength(0);
  });

  it('a forward without a note shows the forwarded text, and a dead device does not hold back the others', async () => {
    const t = await setup();
    const sent = await capture(t.carol, (r) => (r.url === t.subs[0]!.endpoint ? 410 : 201));
    expect(await t.deliver(await t.start(''))).toEqual({ status: 'sent' });
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    const p = await decrypt(sent.find((r) => r.url === t.subs[1]!.endpoint)!.body, t.subs[1]!);
    expect(p).toMatchObject({ notification: { body: 'original' }, app_badge: 1 });
    await vi.waitFor(async () => expect((await subRows(t.carol)).map((r) => r.endpoint)).not.toContain(t.subs[0]!.endpoint));
    expect(await subRows(t.carol)).toHaveLength(2);
  });

  it('no device is pushed while one has the room open; one on another page is skipped alone', async () => {
    const t = await setup();
    const sock = await openSocket(t.devices[0]!.cookie);
    const show = async (roomId: string | null) => {
      sock.ws.send(JSON.stringify({ t: 'presence', visible: true, roomId }));
      await quiet();
    };
    await show(t.dest);
    expect(await t.deliver(await t.start('seen'))).toEqual({ status: 'sent' });
    await quiet();
    expect(t.toCarol).toHaveLength(0);
    await show(null);
    expect(await t.deliver(await t.start('elsewhere'))).toEqual({ status: 'sent' });
    await vi.waitFor(() => expect(t.toCarol).toHaveLength(2));
    await quiet();
    expect(t.toCarol.map((r) => r.url).sort()).toEqual([t.subs[1]!.endpoint, t.subs[2]!.endpoint].sort());
    sock.ws.close();
  });
});
