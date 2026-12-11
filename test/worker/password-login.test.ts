import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { verifyPassword } from '../../src/worker/auth/password';
import { ORIGIN, post, signup, type Me } from './helpers';

function me(cookie: string): Promise<Response> {
  return SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: cookie } });
}

async function body(res: Response): Promise<string> {
  return res.text();
}

describe('password login', () => {
  it('set password then log in from a new device', async () => {
    const { cookie, user } = await signup('Jean Purin');
    expect((await post('/api/me/password', { password: 'longenough', logoutOthers: false }, cookie)).status).toBe(204);
    const res = await post('/api/login/password', { username: user.username.toUpperCase(), password: 'longenough' });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('nc_session=');
    const { user: u } = (await res.json()) as { user: Me };
    expect(u.id).toBe(user.id);
    expect(u.hasPassword).toBe(true);
  });

  it('stores a pbkdf2 hash with 100000 iterations (hashed inside the UserHub DO)', async () => {
    const { cookie, user } = await signup('Jean');
    await post('/api/me/password', { password: 'longenough', logoutOthers: false }, cookie);
    const row = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?')
      .bind(user.id)
      .first<{ password_hash: string }>();
    expect(row?.password_hash).toMatch(/^pbkdf2\$100000\$/);
    expect(await verifyPassword('longenough', row!.password_hash)).toBe(true);
    expect(await verifyPassword('wrong-pass', row!.password_hash)).toBe(false);
  });

  it('short password is rejected', async () => {
    const { cookie } = await signup('Jean');
    const res = await post('/api/me/password', { password: 'short', logoutOthers: false }, cookie);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'too_short' });
  });

  it('setting a password requires a session', async () => {
    const res = await post('/api/me/password', { password: 'longenough', logoutOthers: false });
    expect(res.status).toBe(401);
  });

  it('wrong password, unknown user, and no-password user all return identical 401', async () => {
    const withPw = await signup('Has Password');
    await post('/api/me/password', { password: 'longenough', logoutOthers: false }, withPw.cookie);
    const noPw = await signup('No Password');

    const wrong = await post('/api/login/password', { username: withPw.user.username, password: 'not-the-one' });
    const unknown = await post('/api/login/password', { username: 'nobody-zzzzzz', password: 'longenough' });
    const none = await post('/api/login/password', { username: noPw.user.username, password: 'longenough' });

    for (const r of [wrong, unknown, none]) expect(r.status).toBe(401);
    const bodies = [await body(wrong), await body(unknown), await body(none)];
    expect(bodies[0]).toBe(JSON.stringify({ error: 'invalid' }));
    expect(bodies[1]).toBe(bodies[0]);
    expect(bodies[2]).toBe(bodies[0]);
    expect(wrong.headers.get('set-cookie')).toBeNull();
  });

  it('11th wrong attempt for a username within 15 min is 429', async () => {
    const { user } = await signup('Jean');
    for (let i = 0; i < 10; i++) {
      const r = await post('/api/login/password', { username: user.username, password: 'bad-guess-1' });
      expect(r.status).toBe(401);
    }
    const r = await post('/api/login/password', { username: user.username, password: 'bad-guess-1' });
    expect(r.status).toBe(429);
  });

  it('logoutOthers revokes other sessions but keeps current', async () => {
    const a = await signup('Jean');
    await post('/api/me/password', { password: 'longenough', logoutOthers: false }, a.cookie);
    const login = await post('/api/login/password', { username: a.user.username, password: 'longenough' });
    const b = (login.headers.get('set-cookie') ?? '').split(';')[0]!;
    expect((await me(b)).status).toBe(200);

    expect((await post('/api/me/password', { password: 'newpassword1', logoutOthers: true }, b)).status).toBe(204);
    expect((await me(b)).status).toBe(200);
    expect((await me(a.cookie)).status).toBe(401);
    const relog = await post('/api/login/password', { username: a.user.username, password: 'newpassword1' });
    expect(relog.status).toBe(200);
  });
});
