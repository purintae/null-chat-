import { env, SELF } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { ORIGIN, openSocket, post, signup, type Me } from './helpers';

interface Created {
  requestId: string;
  pollSecret: string;
  expiresAt: number;
}

async function request(username: string): Promise<Created> {
  const res = await post('/api/login/request', { username }, undefined, {
    'User-Agent': 'Mozilla/5.0 (iPhone) Safari/605.1',
  });
  expect(res.status).toBe(202);
  return (await res.json()) as Created;
}

function poll(id: string, secret: string): Promise<Response> {
  return SELF.fetch(`${ORIGIN}/api/login/request/${id}?secret=${encodeURIComponent(secret)}`);
}

describe('login by approval from another device', () => {
  it('new device gets in after the old device approves', async () => {
    const a = await signup('Alice');
    const sock = await openSocket(a.cookie);
    const created = await request(a.user.username);
    expect(created.expiresAt).toBeGreaterThan(Date.now());

    const msg = await sock.next();
    expect(msg).toMatchObject({ t: 'login.request', requestId: created.requestId });

    const pending = await poll(created.requestId, created.pollSecret);
    expect(await pending.json()).toEqual({ status: 'pending' });

    sock.ws.send(JSON.stringify({ t: 'login.decide', requestId: created.requestId, approve: true }));
    let res = await poll(created.requestId, created.pollSecret);
    for (let i = 0; i < 20 && ((await res.clone().json()) as { status: string }).status === 'pending'; i++) {
      await new Promise((r) => setTimeout(r, 25));
      res = await poll(created.requestId, created.pollSecret);
    }
    expect(await res.json()).toEqual({ status: 'approved' });
    const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect(cookie).toContain('nc_session=');

    const meRes = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: cookie } });
    const { user } = (await meRes.json()) as { user: Me };
    expect(user.id).toBe(a.user.id);
    const row = await env.DB.prepare('SELECT device_label FROM sessions WHERE user_id = ? ORDER BY created_at DESC')
      .bind(a.user.id)
      .all<{ device_label: string }>();
    expect(row.results.map((r) => r.device_label)).toContain('iPhone · Safari');
  });

  it('denied request never yields a cookie', async () => {
    const a = await signup('Alice');
    const sock = await openSocket(a.cookie);
    const created = await request(a.user.username);
    await sock.next();
    sock.ws.send(JSON.stringify({ t: 'login.decide', requestId: created.requestId, approve: false }));
    let res = await poll(created.requestId, created.pollSecret);
    for (let i = 0; i < 20 && ((await res.clone().json()) as { status: string }).status === 'pending'; i++) {
      await new Promise((r) => setTimeout(r, 25));
      res = await poll(created.requestId, created.pollSecret);
    }
    expect(await res.json()).toEqual({ status: 'denied' });
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('unknown username returns the same 202 shape and stays pending until expired', async () => {
    const created = await request('nobody-here');
    expect(Object.keys(created).sort()).toEqual(['expiresAt', 'pollSecret', 'requestId']);
    expect(await (await poll(created.requestId, created.pollSecret)).json()).toEqual({ status: 'pending' });
    await env.DB.prepare('UPDATE login_requests SET expires_at = ? WHERE id = ?')
      .bind(Date.now() - 1, created.requestId)
      .run();
    expect(await (await poll(created.requestId, created.pollSecret)).json()).toEqual({ status: 'expired' });
  });

  it('wrong secret or unknown id looks like expired', async () => {
    const a = await signup('Alice');
    const created = await request(a.user.username);
    expect(await (await poll(created.requestId, 'wrong')).json()).toEqual({ status: 'expired' });
    expect(await (await poll('nope', created.pollSecret)).json()).toEqual({ status: 'expired' });
  });

  it('a hub cannot approve a request for another user', async () => {
    const a = await signup('Alice');
    const b = await signup('Bob');
    const sockB = await openSocket(b.cookie);
    const created = await request(a.user.username);
    sockB.ws.send(JSON.stringify({ t: 'login.decide', requestId: created.requestId, approve: true }));
    await new Promise((r) => setTimeout(r, 150));
    const row = await env.DB.prepare('SELECT status FROM login_requests WHERE id = ?')
      .bind(created.requestId)
      .first<{ status: string }>();
    expect(row?.status).toBe('pending');
  });

  it('approved request can be claimed only once', async () => {
    const a = await signup('Alice');
    const created = await request(a.user.username);
    await env.DB.prepare("UPDATE login_requests SET status = 'approved' WHERE id = ?")
      .bind(created.requestId)
      .run();
    const [r1, r2] = await Promise.all([
      poll(created.requestId, created.pollSecret),
      poll(created.requestId, created.pollSecret),
    ]);
    const cookies = [r1, r2].filter((r) => r.headers.get('set-cookie')?.includes('nc_session='));
    expect(cookies).toHaveLength(1);
    const again = await poll(created.requestId, created.pollSecret);
    expect(await again.json()).toEqual({ status: 'expired' });
    expect(again.headers.get('set-cookie')).toBeNull();
  });

  it('does not accept a decision on an expired request', async () => {
    const a = await signup('Alice');
    const sock = await openSocket(a.cookie);
    const created = await request(a.user.username);
    await sock.next();
    await env.DB.prepare('UPDATE login_requests SET expires_at = ? WHERE id = ?')
      .bind(Date.now() - 1, created.requestId)
      .run();
    sock.ws.send(JSON.stringify({ t: 'login.decide', requestId: created.requestId, approve: true }));
    await new Promise((r) => setTimeout(r, 150));
    const row = await env.DB.prepare('SELECT status FROM login_requests WHERE id = ?')
      .bind(created.requestId)
      .first<{ status: string }>();
    expect(row?.status).toBe('pending');
  });

  it('rate limits requests per username', async () => {
    const a = await signup('Alice');
    for (let i = 0; i < 3; i++) await request(a.user.username);
    const res = await post('/api/login/request', { username: a.user.username });
    expect(res.status).toBe(429);
  });
});

describe('login request timing', () => {
  it('answers without waiting on the hub, as for an unknown username', async () => {
    const a = await signup('Alice');
    const ns = env.USER_HUB;
    const realGet = ns.get.bind(ns);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held = 0;
    const spy = vi.spyOn(ns, 'get').mockImplementation(((id: DurableObjectId) => {
      const stub = realGet(id);
      return new Proxy(stub, {
        get(target, prop) {
          if (prop === 'deliver' || prop === 'activityAdd') {
            return async (...args: unknown[]) => {
              held++;
              await gate;
              return (target as unknown as Record<string, (...a: unknown[]) => unknown>)[prop as string]!(...args);
            };
          }
          const v = Reflect.get(target, prop);
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
    }) as typeof ns.get);
    try {
      const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 1500));
      const res = await Promise.race([post('/api/login/request', { username: a.user.username }), timeout]);
      expect(res).not.toBe('timeout');
      expect((res as Response).status).toBe(202);
      expect(held).toBeGreaterThan(0);
    } finally {
      release();
      spy.mockRestore();
    }
  });
});
