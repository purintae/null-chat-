// The pure parts of the service worker (no `self`, no DOM): sw.ts wires them to the worker, and the
// page reuses `sameOriginPath` / `openMessageTarget` for the `{t:'open', url}` message it gets back.

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `renotify` is real but missing from some lib.dom versions. */
export type PushNotificationOptions = NotificationOptions & { renotify?: boolean };

export interface ShownNotification {
  title: string;
  options: PushNotificationOptions;
}

/**
 * Only a same-origin path: one slash, then not another slash or a backslash (`//evil.com`,
 * `/\evil.com`), no scheme, no control character (browsers drop tabs and newlines inside a URL,
 * so `/<tab>/evil.com` would become `//evil.com`). Anything else is the chats root.
 */
export function sameOriginPath(url: unknown): string {
  if (typeof url !== 'string' || url.length > 2048) return '/';
  if (url[0] !== '/' || url[1] === '/' || url[1] === '\\') return '/';
  // eslint-disable-next-line no-control-regex
  if (url.includes('\\') || /[\u0000-\u001f\u007f]/.test(url)) return '/';
  return url;
}

/** Where a tap on a notification goes: its `navigate`, when that is a same-origin path. */
export function clickTarget(data: unknown): string {
  return sameOriginPath(isObject(data) ? data.navigate : undefined);
}

/** The path of a `{t:'open', url}` message from the worker; null for any other message. */
export function openMessageTarget(message: unknown): string | null {
  if (!isObject(message) || message.t !== 'open') return null;
  return sameOriginPath(message.url);
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** The push payload (src/worker/push/payload.ts) as a notification; null when it is not one. */
export function toNotification(payload: unknown): ShownNotification | null {
  if (!isObject(payload) || !isObject(payload.notification)) return null;
  const n = payload.notification;
  const title = str(n.title);
  // `renotify` without a tag throws in the browser, so a tagless payload is junk too.
  const tag = str(n.tag);
  if (title === undefined || tag === undefined) return null;
  const extra = isObject(payload.data) ? payload.data : {};
  const data: Record<string, string> = { navigate: typeof n.navigate === 'string' ? n.navigate : '/' };
  for (const k of ['kind', 'roomId', 'messageId'] as const) {
    const v = str(extra[k]);
    if (v !== undefined) data[k] = v;
  }
  return { title, options: { body: typeof n.body === 'string' ? n.body : '', tag, renotify: true, icon: '/icons/icon-192.png', data } };
}

/** Shown when a push is not readable: Safari drops a subscription whose pushes show nothing. */
export function fallbackNotification(): ShownNotification {
  return { title: 'Null[Chat]', options: { icon: '/icons/icon-192.png', data: { navigate: '/' } } };
}

/** The badge count of a push: a non-negative integer, else null (leave the badge as it is). */
export function badgeOf(payload: unknown): number | null {
  if (!isObject(payload)) return null;
  const n = payload.app_badge;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null;
}
