import { SELF } from 'cloudflare:test';
import type { Me } from '../../src/shared/types';

export const ORIGIN = 'https://chat.test';

export type { Me };

export function post(
  path: string,
  body: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return SELF.fetch(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ORIGIN,
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

/** Signs up a new user; `cookie` is a `name=value` pair for a Cookie header. */
export async function signup(name: string): Promise<{ cookie: string; user: Me }> {
  const res = await post('/api/signup', { profileName: name });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status}`);
  const setCookie = res.headers.get('set-cookie') ?? '';
  const cookie = setCookie.split(';')[0] ?? '';
  const { user } = (await res.json()) as { user: Me };
  return { cookie, user };
}
