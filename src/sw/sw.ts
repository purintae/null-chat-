// The service worker: push, and the offline app shell. Built on its own to dist/client/sw.js as one
// classic script (vite.sw.config.ts), so keep every import here free of shared chunks. The decisions
// live in handlers.ts; this file only wires them to the worker.
import {
  badgeOf,
  cacheFirst,
  clickTarget,
  fallbackNotification,
  networkFirstShell,
  precacheShell,
  routeFor,
  shellCacheName,
  staleCaches,
  toNotification,
  type ShellManifest,
} from './handlers';

/** The shell's file list and version, embedded by vite.sw.config.ts from the app build. */
declare const __SHELL__: string;

const sw = self as unknown as ServiceWorkerGlobalScope;
const shell = JSON.parse(__SHELL__) as ShellManifest;
const CACHE = shellCacheName(shell.version);
const openShellCache = () => caches.open(CACHE);

type BadgeNav = { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

function setBadge(n: number): Promise<void> {
  const nav = sw.navigator as unknown as BadgeNav;
  const call = n === 0 ? nav.clearAppBadge?.() : nav.setAppBadge?.(n);
  return (call ?? Promise.resolve()).catch(() => {});
}

// A failed precache fails the install, so the old worker (and its cache) stays in charge.
sw.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const cache = await openShellCache();
      await precacheShell(shell, { fetch: (path, cacheMode) => fetch(path, { cache: cacheMode }), put: (path, res) => cache.put(path, res) });
      await sw.skipWaiting();
    })(),
  ),
);

sw.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      const names = await caches.keys().catch(() => []);
      await Promise.all(staleCaches(names, CACHE).map((name) => caches.delete(name).catch(() => false)));
      await sw.clients.claim();
    })(),
  ),
);

const timers = { set: (fn: () => void, ms: number) => setTimeout(fn, ms), clear: (id: unknown) => clearTimeout(id as number) };

// network-only (/api, /sw.js, other origins, non-GET, anything else): no respondWith, so the browser
// fetches it as if there were no worker. respondWith is called synchronously, inside the event.
sw.addEventListener('fetch', (event) => {
  const { request } = event;
  const route = routeFor(new URL(request.url), request.mode, request.method, sw.location.origin);
  if (route === 'network-first-shell') {
    event.respondWith(
      networkFirstShell(request, { fetch: (req) => fetch(req), cachedShell: () => openShellCache().then((cache) => cache.match('/')), timers }),
    );
  } else if (route === 'cache-first') {
    event.respondWith(
      cacheFirst(request, {
        match: (url) => openShellCache().then((cache) => cache.match(url)),
        fetch: (req) => fetch(req),
        put: (url, res) => openShellCache().then((cache) => cache.put(url, res)),
        keep: (pending) => {
          try {
            event.waitUntil(pending);
          } catch {
            // the event already ended: the store still runs, the worker may just stop sooner
          }
        },
      }),
    );
  }
});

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
