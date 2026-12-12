// The service worker: push only (no fetch handler, no cache). Built on its own to dist/client/sw.js
// as one classic script (vite.sw.config.ts), so keep every import here free of shared chunks.
import { badgeOf, clickTarget, fallbackNotification, toNotification } from './handlers';

const sw = self as unknown as ServiceWorkerGlobalScope;

type BadgeNav = { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

function setBadge(n: number): Promise<void> {
  const nav = sw.navigator as unknown as BadgeNav;
  const call = n === 0 ? nav.clearAppBadge?.() : nav.setAppBadge?.(n);
  return (call ?? Promise.resolve()).catch(() => {});
}

sw.addEventListener('install', () => void sw.skipWaiting());
sw.addEventListener('activate', (event) => event.waitUntil(sw.clients.claim()));

sw.addEventListener('push', (event) => {
  let payload: unknown = null;
  try {
    payload = event.data?.json() ?? null;
  } catch {
    /* not JSON: shown as the generic notification */
  }
  const shown = toNotification(payload) ?? fallbackNotification();
  const badge = badgeOf(payload);
  event.waitUntil(Promise.all([sw.registration.showNotification(shown.title, shown.options), badge === null ? undefined : setBadge(badge)]));
});

sw.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = clickTarget(event.notification.data);
  event.waitUntil(
    (async () => {
      const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const target = windows[0];
      if (target) {
        await target.focus().catch(() => undefined);
        target.postMessage({ t: 'open', url });
        return;
      }
      await sw.clients.openWindow(url);
    })(),
  );
});
