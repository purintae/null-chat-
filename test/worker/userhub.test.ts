import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { ClientMsg } from '../../src/shared/protocol';
import { createSession } from '../../src/worker/auth/session';
import type { UserHub } from '../../src/worker/do/userhub';
import { del, ORIGIN, openSocket, post, signup } from './helpers';

/** A second session (device) for an existing user. */
async function secondDevice(userId: string): Promise<{ cookie: string; sessionId: string }> {
  const { token, sessionId } = await createSession(env, userId, 'Android · Chrome');
  return { cookie: `nc_session=${token}`, sessionId };
}

function hubOf(userId: string) {
  return env.USER_HUB.get(env.USER_HUB.idFromName(userId));
}

describe('socket upgrade', () => {
  it('requires a session', async () => {
    const res = await SELF.fetch(`${ORIGIN}/api/socket`, {
      headers: { Upgrade: 'websocket', Origin: ORIGIN },
    });
    expect(res.status).toBe(401);
  });

  it('rejects an upgrade without an Origin header', async () => {
    const { cookie } = await signup('Jean');
    const res = await SELF.fetch(`${ORIGIN}/api/socket`, {
      headers: { Upgrade: 'websocket', Cookie: cookie },
    });
    expect(res.status).toBe(403);
  });

  it('rejects a non-upgrade request', async () => {
    const { cookie } = await signup('Jean');
    const res = await SELF.fetch(`${ORIGIN}/api/socket`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(426);
  });
});

describe('UserHub sockets', () => {
  it('first frame after upgrade is clock', async () => {
    const { cookie } = await signup('Jean');
    const before = Date.now();
    const sock = await openSocket(cookie, { keepClock: true });
    const first = await sock.next();
    expect(first.t).toBe('clock');
    const now = (first as { now: number }).now;
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
    sock.ws.close();
  });

  it('deliver reaches every open socket of the user', async () => {
    const { cookie, user } = await signup('Jean');
    const a = await openSocket(cookie);
    const b = await openSocket(cookie);
    await hubOf(user.id).deliver({ t: 'rooms.changed' });
    expect(await a.next()).toEqual({ t: 'rooms.changed' });
    expect(await b.next()).toEqual({ t: 'rooms.changed' });
    expect(await hubOf(user.id).isOnline()).toBe(true);
    a.ws.close();
    b.ws.close();
  });

  it('revoking a session closes its socket with 4001', async () => {
    const { cookie, user } = await signup('Jean');
    const dev = await secondDevice(user.id);
    const sock = await openSocket(dev.cookie);
    const res = await SELF.fetch(`${ORIGIN}/api/sessions/${dev.sessionId}`, {
      method: 'DELETE',
      headers: { Cookie: cookie, Origin: ORIGIN },
    });
    expect(res.status).toBe(204);
    expect((await sock.closed).code).toBe(4001);
    const after = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: dev.cookie } });
    expect(after.status).toBe(401);
  });

  it('cannot revoke another user session', async () => {
    const jean = await signup('Jean');
    const other = await signup('Other');
    const dev = await secondDevice(other.user.id);
    const res = await SELF.fetch(`${ORIGIN}/api/sessions/${dev.sessionId}`, {
      method: 'DELETE',
      headers: { Cookie: jean.cookie, Origin: ORIGIN },
    });
    expect(res.status).toBe(404);
    const still = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: dev.cookie } });
    expect(still.status).toBe(200);
  });

  it('logout from device A does not close device B socket', async () => {
    const a = await signup('Jean');
    const dev = await secondDevice(a.user.id);
    const sockA = await openSocket(a.cookie);
    const sockB = await openSocket(dev.cookie);
    expect((await post('/api/logout', {}, a.cookie)).status).toBe(200);
    expect((await sockA.closed).code).toBe(4001);
    await hubOf(a.user.id).deliver({ t: 'friends.changed' });
    expect(await sockB.next()).toEqual({ t: 'friends.changed' });
    sockB.ws.close();
  });

  it('logoutOthers closes the other devices sockets only', async () => {
    const a = await signup('Jean');
    const dev = await secondDevice(a.user.id);
    const sockA = await openSocket(a.cookie);
    const sockB = await openSocket(dev.cookie);
    const res = await post('/api/me/password', { password: 'longenough', logoutOthers: true }, a.cookie);
    expect(res.status).toBe(204);
    expect((await sockB.closed).code).toBe(4001);
    await hubOf(a.user.id).deliver({ t: 'rooms.changed' });
    expect(await sockA.next()).toEqual({ t: 'rooms.changed' });
    sockA.ws.close();
  });

  it('invalid JSON closes the socket with 1008', async () => {
    const { cookie } = await signup('Jean');
    const sock = await openSocket(cookie);
    sock.ws.send('not json {');
    expect((await sock.closed).code).toBe(1008);
  });

  it('unknown message type closes the socket with 1008', async () => {
    const { cookie } = await signup('Jean');
    const sock = await openSocket(cookie);
    sock.ws.send(JSON.stringify({ t: 'bogus' }));
    expect((await sock.closed).code).toBe(1008);
  });

  it('accepts a presence message and stays open', async () => {
    const { cookie, user } = await signup('Jean');
    const sock = await openSocket(cookie);
    sock.ws.send(JSON.stringify({ t: 'presence', visible: true, roomId: null }));
    sock.ws.send(JSON.stringify({ t: 'typing', roomId: 'r1' }));
    await hubOf(user.id).deliver({ t: 'rooms.changed' });
    expect(await sock.next()).toEqual({ t: 'rooms.changed' });
    sock.ws.close();
  });

  it('answers ping with pong without waking the app code', async () => {
    const { cookie } = await signup('Jean');
    const sock = await openSocket(cookie);
    const pong = new Promise<string>((resolve) =>
      sock.ws.addEventListener('message', (ev) => {
        if (ev.data === 'pong') resolve('pong');
      }),
    );
    sock.ws.send('ping');
    expect(await pong).toBe('pong');
    sock.ws.close();
  });
});

describe('sessions endpoints', () => {
  it('lists the sessions with the current one flagged', async () => {
    const { cookie, user } = await signup('Jean');
    const dev = await secondDevice(user.id);
    const res = await SELF.fetch(`${ORIGIN}/api/sessions`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const list = (await res.json()) as Array<{ id: string; deviceLabel: string; lastSeenAt: number; current: boolean }>;
    expect(list).toHaveLength(2);
    expect(list.filter((s) => s.current)).toHaveLength(1);
    expect(list.find((s) => s.id === dev.sessionId)?.current).toBe(false);
    expect(list.find((s) => s.id === dev.sessionId)?.deviceLabel).toBe('Android · Chrome');
  });
});

describe('online fan-out', () => {
  async function befriend(a: string, b: string): Promise<void> {
    const [x, y] = a < b ? [a, b] : [b, a];
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO relationships (user_a, user_b, status, created_at, updated_at) VALUES (?, ?, 'friends', ?, ?)",
    )
      .bind(x, y, now, now)
      .run();
  }

  it('tells friends when the first socket opens and the last one closes', async () => {
    const jean = await signup('Jean');
    const friend = await signup('Friend');
    await befriend(jean.user.id, friend.user.id);
    const watcher = await openSocket(friend.cookie);

    const s1 = await openSocket(jean.cookie);
    expect(await watcher.next()).toEqual({ t: 'online', userId: jean.user.id, online: true });
    // A second socket is not a 0 -> 1 transition.
    const s2 = await openSocket(jean.cookie);
    s1.ws.close();
    await s1.closed.catch(() => undefined);
    s2.ws.close();
    expect(await watcher.next()).toEqual({ t: 'online', userId: jean.user.id, online: false });
    watcher.ws.close();
  });
});

describe('revoked sessions lose their sockets', () => {
  type U = Awaited<ReturnType<typeof signup>>;

  async function friends(): Promise<{ a: U; b: U; roomId: string }> {
    const a = await signup('Alice');
    const b = await signup('Bob');
    await post('/api/friends/requests', { username: b.user.username }, a.cookie);
    await post(`/api/friends/${a.user.id}/accept`, {}, b.cookie);
    const row = await env.DB.prepare('SELECT room_id FROM room_members WHERE user_id = ?')
      .bind(a.user.id)
      .first<{ room_id: string }>();
    return { a, b, roomId: row!.room_id };
  }

  /** Runs `kick` inside the hub while `close()` throws for the sockets `failFor` picks. */
  async function kickWithFailingClose(
    userId: string,
    failFor: (calls: number) => boolean,
    kick: (hub: UserHub) => Promise<void>,
  ): Promise<number> {
    return runInDurableObject(hubOf(userId), async (instance: UserHub) => {
      const original = WebSocket.prototype.close;
      let calls = 0;
      let thrown = 0;
      WebSocket.prototype.close = function (this: WebSocket, ...args: Parameters<WebSocket['close']>) {
        calls++;
        if (failFor(calls)) {
          thrown++;
          throw new Error('close failed');
        }
        return original.apply(this, args);
      };
      try {
        await kick(instance);
      } finally {
        WebSocket.prototype.close = original;
      }
      return thrown;
    });
  }

  function rawUpgrade(userId: string, sessionId: string): Promise<Response> {
    return hubOf(userId).fetch('https://hub/socket', {
      headers: { Upgrade: 'websocket', 'X-User-Id': userId, 'X-Session-Id': sessionId },
    });
  }

  async function closeCodeOf(res: Response): Promise<number> {
    const ws = res.webSocket;
    if (res.status !== 101 || !ws) throw new Error(`no socket: ${res.status}`);
    const code = new Promise<number>((resolve) => ws.addEventListener('close', (ev) => resolve(ev.code)));
    ws.accept();
    return code;
  }

  it('a close that throws for one socket does not stop the others closing', async () => {
    const { user } = await signup('Jean');
    const d1 = await secondDevice(user.id);
    const d2 = await secondDevice(user.id);
    const s1 = await openSocket(d1.cookie);
    const s2 = await openSocket(d2.cookie);
    const thrown = await kickWithFailingClose(
      user.id,
      (n) => n === 1,
      (hub) => hub.kickSessions([d1.sessionId, d2.sessionId]),
    );
    expect(thrown).toBe(1);
    const first = await Promise.race([s1.closed.then((c) => ({ c, other: s2 })), s2.closed.then((c) => ({ c, other: s1 }))]);
    expect(first.c.code).toBe(4001);
    // The socket whose close threw is still open, but its next frame is refused.
    first.other.ws.send(JSON.stringify({ t: 'typing', roomId: 'r1' }));
    expect((await first.other.closed).code).toBe(4001);
  });

  it('a revoked session whose socket stayed open cannot send, edit, unsend or approve a login', async () => {
    const { a, roomId } = await friends();
    const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
    const msgId = crypto.randomUUID();
    expect((await room.send(a.user.id, { id: msgId, text: 'original' })).ok).toBe(true);
    const created = (await (await post('/api/login/request', { username: a.user.username })).json()) as {
      requestId: string;
    };

    const frames: ClientMsg[] = [
      { t: 'send', roomId, id: crypto.randomUUID(), text: 'from a revoked device' },
      { t: 'edit', roomId, id: msgId, text: 'edited by a revoked device' },
      { t: 'unsend', roomId, id: msgId },
      { t: 'login.decide', requestId: created.requestId, approve: true },
    ];
    for (const frame of frames) {
      const dev = await secondDevice(a.user.id);
      const sock = await openSocket(dev.cookie);
      await kickWithFailingClose(a.user.id, () => true, (hub) => hub.kickSessions([dev.sessionId]));
      sock.ws.send(JSON.stringify(frame));
      expect((await sock.closed).code, frame.t).toBe(4001);
    }

    const history = (await room.history(a.user.id, {}))!;
    expect(history.map((m) => ({ id: m.id, text: m.text, deletedAt: m.deletedAt }))).toEqual([
      { id: msgId, text: 'original', deletedAt: null },
    ]);
    const req = await env.DB.prepare('SELECT status FROM login_requests WHERE id = ?')
      .bind(created.requestId)
      .first<{ status: string }>();
    expect(req?.status).toBe('pending');
  });

  it('an upgrade that raced a revoke gets a socket that closes with 4001 at once', async () => {
    const { user } = await signup('Jean');
    const dev = await secondDevice(user.id);
    await hubOf(user.id).kickSessions([dev.sessionId]);
    expect(await closeCodeOf(await rawUpgrade(user.id, dev.sessionId))).toBe(4001);
    expect(await hubOf(user.id).isOnline()).toBe(false);
  });

  it('DELETE /sessions/:id on an already revoked session still closes its socket', async () => {
    const { cookie, user } = await signup('Jean');
    const dev = await secondDevice(user.id);
    const sock = await openSocket(dev.cookie);
    // An earlier attempt revoked the row, but its kick never reached the hub.
    await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').bind(Date.now(), dev.sessionId).run();
    expect((await del(`/api/sessions/${dev.sessionId}`, cookie)).status).toBe(204);
    expect((await sock.closed).code).toBe(4001);
  });

  it('logout on an already revoked session still closes its socket', async () => {
    const { cookie, user } = await signup('Jean');
    const sock = await openSocket(cookie);
    const row = await env.DB.prepare('SELECT id FROM sessions WHERE user_id = ?').bind(user.id).first<{ id: string }>();
    await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').bind(Date.now(), row!.id).run();
    expect((await post('/api/logout', {}, cookie)).status).toBe(200);
    expect((await sock.closed).code).toBe(4001);
  });

  it('logoutOthers on already revoked sessions still closes their sockets', async () => {
    const { cookie, user } = await signup('Jean');
    const dev = await secondDevice(user.id);
    const sock = await openSocket(dev.cookie);
    await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').bind(Date.now(), dev.sessionId).run();
    expect((await post('/api/me/password', { password: 'longenough', logoutOthers: true }, cookie)).status).toBe(204);
    expect((await sock.closed).code).toBe(4001);
  });

  it('admin disable closes every socket and refuses an upgrade that raced it', async () => {
    const admin = await signup('Admin');
    await env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(admin.user.id).run();
    const target = await signup('Target');
    const dev = await secondDevice(target.user.id);
    const s1 = await openSocket(target.cookie);
    const s2 = await openSocket(dev.cookie);
    expect((await post(`/api/admin/users/${target.user.id}/disable`, {}, admin.cookie)).status).toBe(204);
    expect((await s1.closed).code).toBe(4001);
    expect((await s2.closed).code).toBe(4001);
    expect(await closeCodeOf(await rawUpgrade(target.user.id, dev.sessionId))).toBe(4001);
  });
});
