import { SELF } from 'cloudflare:test';
import type { Me } from '../../src/shared/types';
import type { ServerMsg } from '../../src/shared/protocol';

export const ORIGIN = 'https://chat.test';

export type { Me };

export const put = (path: string, body: unknown, cookie?: string): Promise<Response> =>
  SELF.fetch(`${ORIGIN}${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });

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

/** GET or DELETE (no body) with an optional session cookie. */
export function call(method: 'GET' | 'DELETE', path: string, cookie?: string): Promise<Response> {
  return SELF.fetch(`${ORIGIN}${path}`, {
    method,
    headers: { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
  });
}
export const get = (path: string, cookie?: string): Promise<Response> => call('GET', path, cookie);
export const del = (path: string, cookie?: string): Promise<Response> => call('DELETE', path, cookie);

/** Signs up a new user; `cookie` is a `name=value` pair for a Cookie header. */
export async function signup(name: string): Promise<{ cookie: string; user: Me }> {
  const res = await post('/api/signup', { profileName: name });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status}`);
  const setCookie = res.headers.get('set-cookie') ?? '';
  const cookie = setCookie.split(';')[0] ?? '';
  const { user } = (await res.json()) as { user: Me };
  return { cookie, user };
}

export interface TestSocket {
  ws: WebSocket;
  next(): Promise<ServerMsg>;
  /** Resolves with the close code/reason once the server closes the socket. */
  closed: Promise<{ code: number; reason: string }>;
}

/**
 * Opens `/api/socket` as the user behind `cookie`; messages are queued for `next()`. The clock
 * frame every socket starts with is dropped unless `keepClock` is set.
 */
export async function openSocket(cookie: string, opts: { keepClock?: boolean } = {}): Promise<TestSocket> {
  const res = await SELF.fetch(`${ORIGIN}/api/socket`, {
    headers: { Upgrade: 'websocket', Origin: ORIGIN, Cookie: cookie },
  });
  const ws = res.webSocket;
  if (res.status !== 101 || !ws) throw new Error(`socket upgrade failed: ${res.status}`);
  ws.accept();

  const queue: ServerMsg[] = [];
  const waiters: Array<(m: ServerMsg) => void> = [];
  ws.addEventListener('message', (ev) => {
    if (ev.data === 'pong') return; // auto-response, not a ServerMsg
    const msg = JSON.parse(ev.data as string) as ServerMsg;
    if (msg.t === 'clock' && !opts.keepClock) return;
    const w = waiters.shift();
    if (w) w(msg);
    else queue.push(msg);
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    ws.addEventListener('close', (ev) => {
      // Complete the close handshake so the DO sees the close.
      ws.close(ev.code === 1005 ? 1000 : ev.code, ev.reason);
      resolve({ code: ev.code, reason: ev.reason });
    });
  });

  return {
    ws,
    closed,
    next: () =>
      new Promise<ServerMsg>((resolve, reject) => {
        const queued = queue.shift();
        if (queued) return resolve(queued);
        const timer = setTimeout(() => {
          const i = waiters.indexOf(waiter);
          if (i !== -1) waiters.splice(i, 1);
          reject(new Error('timed out waiting for socket message'));
        }, 2000);
        const waiter = (m: ServerMsg): void => {
          clearTimeout(timer);
          resolve(m);
        };
        waiters.push(waiter);
      }),
  };
}

/** Collects frames until both an ack/nack and an events frame were seen, in either order. */
export async function collect(s: TestSocket): Promise<{ reply: ServerMsg; events: ServerMsg }> {
  let reply: ServerMsg | undefined;
  let events: ServerMsg | undefined;
  for (let i = 0; i < 10 && !(reply && events); i++) {
    const m = await s.next();
    if (m.t === 'ack' || m.t === 'nack') reply = m;
    else if (m.t === 'events') events = m;
  }
  if (!reply || !events) throw new Error('missing reply or events');
  return { reply, events };
}

/** Next frame that is not an activity ping, for tests that predate the activity log. */
export async function nextNoActivity(s: TestSocket): Promise<ServerMsg> {
  for (;;) {
    const m = await s.next();
    if (m.t !== 'activity.changed' && m.t !== 'activity.seen') return m;
  }
}
