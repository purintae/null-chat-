import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/worker/auth/session';
import { ORIGIN, openSocket, post, signup } from './helpers';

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
      sock.ws.addEventListener('message', (ev) => resolve(ev.data as string)),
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
