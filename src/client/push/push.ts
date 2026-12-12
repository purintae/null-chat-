// Web Push on the page side: support check, subscribe / unsubscribe, the app-icon badge and closing
// notifications. The service worker is src/sw; the server side is src/worker/push (spec 7.5).
import { api } from '../api';
import { currentPlatform } from '../lib/platform';

export type PushSupport = 'ok' | 'needs-install' | 'unsupported' | 'denied';

const READY_TIMEOUT_MS = 10_000;

/**
 * Whether this browser can take pushes. iOS Safari outside the home-screen app has no PushManager
 * at all, so "install first" is answered before "unsupported".
 */
export function pushSupport(): PushSupport {
  const { ios, standalone } = currentPlatform();
  if (ios && !standalone) return 'needs-install';
  if (!('serviceWorker' in navigator) || !('PushManager' in globalThis) || !('Notification' in globalThis)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return 'ok';
}

function urlBase64ToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64url.length / 4) * 4, '=');
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** The registration, without waiting for one to appear (no worker in dev). */
async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  try {
    return await navigator.serviceWorker?.getRegistration();
  } catch {
    return undefined;
  }
}

function toBody(sub: PushSubscription): { endpoint: string; keys: { p256dh: string; auth: string } } | null {
  const j = sub.toJSON();
  const p256dh = j.keys?.p256dh;
  const auth = j.keys?.auth;
  return j.endpoint && p256dh && auth ? { endpoint: j.endpoint, keys: { p256dh, auth } } : null;
}

async function ready(): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('sw_not_ready')), READY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function subscribeAndSend(permission: NotificationPermission): Promise<'on' | 'denied' | 'failed'> {
  if (permission !== 'granted') return 'denied';
  let sub: PushSubscription | undefined;
  try {
    const reg = await ready();
    const { publicKey } = await api.pushConfig();
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(publicKey) });
    const body = toBody(sub);
    if (!body) throw new Error('bad_subscription');
    await api.putPushSubscription(body);
    return 'on';
  } catch {
    // Keep both sides the same: no server record, so no browser subscription either.
    await sub?.unsubscribe().catch(() => false);
    return 'failed';
  }
}

/**
 * Asks for permission, then subscribes and tells the server. Call it from a tap and nothing else:
 * `Notification.requestPermission()` is the first thing that runs, with no await before it
 * (iOS refuses the prompt outside a user gesture).
 */
export function enablePush(): Promise<'on' | 'denied' | 'failed'> {
  let asked: Promise<NotificationPermission>;
  try {
    asked = Promise.resolve(Notification.requestPermission());
  } catch {
    return Promise.resolve('failed');
  }
  return asked.then(subscribeAndSend, () => 'failed' as const);
}

/** Forgets this browser's subscription on the server and in the browser. Never throws. */
export async function disablePush(): Promise<void> {
  try {
    const sub = await (await registration())?.pushManager.getSubscription();
    if (!sub) return;
    await api.deletePushSubscription(sub.endpoint).catch(() => {});
    await sub.unsubscribe().catch(() => false);
  } catch {
    /* nothing more to undo */
  }
}

/** Permission granted and a subscription in this browser. */
export async function isPushOn(): Promise<boolean> {
  if (!('Notification' in globalThis) || Notification.permission !== 'granted') return false;
  try {
    return (await (await registration())?.pushManager.getSubscription()) != null;
  } catch {
    return false;
  }
}

/**
 * On app start, signed in: sends the existing subscription again so the server binds it to this
 * session (a re-login on the same browser keeps the subscription). Fire and forget.
 */
export async function resyncPush(): Promise<void> {
  try {
    if (!('Notification' in globalThis) || Notification.permission !== 'granted') return;
    const sub = await (await registration())?.pushManager.getSubscription();
    const body = sub ? toBody(sub) : null;
    if (body) await api.putPushSubscription(body);
  } catch {
    /* the next start tries again */
  }
}

type BadgeNav = { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

/** The number on the app icon; 0 clears it. Nothing where the browser has no badge. */
export function setBadge(n: number): void {
  const nav = navigator as unknown as BadgeNav;
  try {
    const call = n <= 0 ? nav.clearAppBadge?.() : nav.setAppBadge?.(n);
    void call?.catch(() => {});
  } catch {
    /* badge refused: it is only a hint */
  }
}

/** Closes a room's notifications: all of them, or only the one for `messageId`. Never throws. */
export async function closeRoomNotifications(roomId: string, messageId?: string): Promise<void> {
  try {
    const reg = await registration();
    if (!reg) return;
    for (const n of await reg.getNotifications({ tag: roomId })) {
      if (messageId === undefined || (n.data as { messageId?: unknown } | null)?.messageId === messageId) n.close();
    }
  } catch {
    /* nothing shown, nothing to close */
  }
}
