// The pure parts of the service worker (no `self`, no DOM): sw.ts wires them to the worker, and the
// page reuses `sameOriginPath` / `openMessageTarget` for the `{t:'open', url}` message it gets back.
// Push first, then the offline app shell (fetch, cache, install and activate).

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

// ---- The offline app shell ----
// Cache Storage holds only the build's own files, the same for every account: anything under /api
// (files, thumbs, avatars, link-preview images, the socket) is never cached, so signing out needs no
// cache code. Per-account offline data lives in IndexedDB (client/local), wiped on sign-out.

/** How the worker answers a request. `network-only` means no respondWith at all. */
export type Route = 'network-first-shell' | 'cache-first' | 'network-only';

/** How long a navigation waits for the network before it opens the cached shell. */
export const SHELL_NETWORK_TIMEOUT_MS = 3_000;

const SHELL_CACHE_PREFIX = 'nullchat-shell-';

/**
 * What the worker's own build embeds (vite.sw.config.ts, from scripts/shell-manifest.mjs after the
 * app build): `required` is `/` and every file under /assets, `optional` the fonts, icons and web
 * manifest, `entryAssets` the /assets URLs the built index.html names, and `version` a short SHA-256
 * over all of their paths and bytes, so any change gives new sw.js bytes and a new cache.
 */
export interface ShellManifest {
  version: string;
  required: string[];
  optional: string[];
  entryAssets: string[];
}

export function shellCacheName(version: string): string {
  return `${SHELL_CACHE_PREFIX}${version}`;
}

/** At activate: every cache but the current one (nothing else in this origin uses Cache Storage). */
export function staleCaches(names: readonly string[], current: string): string[] {
  return names.filter((name) => name !== current);
}

const CACHE_FIRST_PREFIXES = ['/assets/', '/fonts/', '/icons/'];

/**
 * The route of a request. `/api` comes before the navigation check, so a file opened in a tab is
 * never answered from or written to the cache; `url.pathname` is already normalized (`..` and
 * `%2e%2e` resolved) by the URL parser.
 */
export function routeFor(url: URL, mode: RequestMode, method: string, origin: string): Route {
  if (method !== 'GET' || url.origin !== origin) return 'network-only';
  const path = url.pathname;
  if (path === '/api' || path.startsWith('/api/') || path === '/sw.js') return 'network-only';
  if (mode === 'navigate') return 'network-first-shell';
  if (path === '/manifest.webmanifest' || CACHE_FIRST_PREFIXES.some((p) => path.startsWith(p))) return 'cache-first';
  return 'network-only';
}

/**
 * Whether a network answer for a cache-first path may be kept: a full 200 from this origin, not
 * redirected, not `no-store`. Also never `private` (per-user by definition) nor HTML (the
 * single-page-application fallback answers a missing static file with index.html and 200).
 */
export function isStorable(res: Response): boolean {
  if (res.status !== 200 || res.type !== 'basic' || res.redirected) return false;
  if (/(^|[\s,])(no-store|private)([\s,=]|$)/i.test(res.headers.get('Cache-Control') ?? '')) return false;
  return !(res.headers.get('Content-Type') ?? '').toLowerCase().startsWith('text/html');
}

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(id: unknown): void;
}

export interface ShellDeps {
  fetch(request: Request): Promise<Response>;
  /** The cached `/` of the current version, if any. */
  cachedShell(): Promise<Response | undefined>;
  timers: Timers;
}

/**
 * A navigation: the network answer wins if it comes within SHELL_NETWORK_TIMEOUT_MS with a status
 * under 500; a timeout, a network error or a 5xx opens the cached shell instead. With no cached
 * shell it is the network outcome as it is (waited for; an error stays an error). It never writes
 * to the cache: a navigation answer may be anything the server sends for that path.
 */
export async function networkFirstShell(request: Request, deps: ShellDeps): Promise<Response> {
  const network = deps.fetch(request);
  let timer: unknown;
  const timedOut = new Promise<null>((resolve) => {
    timer = deps.timers.set(() => resolve(null), SHELL_NETWORK_TIMEOUT_MS);
  });
  // null: the timer ran out or the network failed. This catch also keeps a late failure, after the
  // shell was served, from being an unhandled rejection.
  const first = await Promise.race([network.catch(() => null), timedOut]);
  deps.timers.clear(timer);
  if (first !== null && first.status < 500) return first;
  const cached = await deps.cachedShell().catch(() => undefined);
  return cached ?? network;
}

export interface CacheFirstDeps {
  /** A lookup in the current version's cache only. */
  match(url: string): Promise<Response | undefined>;
  fetch(request: Request): Promise<Response>;
  put(url: string, res: Response): Promise<void>;
  /** Keeps the worker alive for a store that finishes after the response (event.waitUntil). */
  keep(pending: Promise<unknown>): void;
}

/**
 * The build's own files: from the cache, else from the network, kept only when isStorable. Anything
 * else passes through unchanged and a network failure stays a failure, so a chunk the deploy no
 * longer has still fails to load and the stale-chunk guard (client/lib/staleChunk.ts) reloads.
 */
export async function cacheFirst(request: Request, deps: CacheFirstDeps): Promise<Response> {
  const hit = await deps.match(request.url).catch(() => undefined);
  if (hit) return hit;
  const res = await deps.fetch(request);
  if (isStorable(res)) deps.keep(deps.put(request.url, res.clone()).catch(() => undefined));
  return res;
}

export interface PrecacheDeps {
  fetch(path: string, cache: RequestCache): Promise<Response>;
  put(path: string, res: Response): Promise<void>;
}

/**
 * The headers the stored `/` keeps: its type, and the security headers, should the server ever set them
 * (today it sets none on `/`). Never `Content-Encoding` or `Content-Length`: the copy holds the decoded
 * bytes, which a browser trusting those (WebKit is unverified) would decode again or cut short.
 */
const SHELL_HEADERS = ['Content-Type', 'Content-Security-Policy', 'Permissions-Policy', 'Referrer-Policy', 'X-Content-Type-Options', 'X-Frame-Options'];

/**
 * `/` fetched past the HTTP cache. It must name every entry asset of this build, else a newer deploy
 * is live (its own sw.js installs next). Stored as a plain copy: Safari refuses a redirected
 * response as the answer to a navigation.
 */
async function shellCopy(res: Response, entryAssets: readonly string[]): Promise<Response> {
  if (res.status !== 200 || res.type !== 'basic') throw new Error(`/ answered ${res.status} (${res.type})`);
  const bytes = await res.arrayBuffer();
  const html = new TextDecoder().decode(bytes);
  const missing = entryAssets.filter((url) => !html.includes(url));
  if (missing.length > 0) throw new Error(`/ is from another deploy (no ${missing.join(', ')})`);
  const headers = new Headers();
  for (const name of SHELL_HEADERS) {
    const value = res.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(bytes, { status: res.status, statusText: res.statusText, headers });
}

/**
 * The install: every required file is fetched before anything is stored, and any failure rejects,
 * so the install fails and the old worker stays. The other files revalidate (`no-cache`): a copy in
 * the HTTP cache is used only once the server confirms it. The best-effort files are skipped on
 * failure (the runtime cache-first fills them later).
 */
export async function precacheShell(shell: ShellManifest, deps: PrecacheDeps): Promise<void> {
  const root = await shellCopy(await deps.fetch('/', 'reload'), shell.entryAssets);
  const assets = await Promise.all(
    shell.required
      .filter((path) => path !== '/')
      .map(async (path) => {
        const res = await deps.fetch(path, 'no-cache');
        if (!isStorable(res)) throw new Error(`${path} answered ${res.status} (${res.type})`);
        return [path, res] as const;
      }),
  );
  await Promise.all([deps.put('/', root), ...assets.map(([path, res]) => deps.put(path, res))]);
  await Promise.all(
    shell.optional.map(async (path) => {
      try {
        const res = await deps.fetch(path, 'no-cache');
        if (isStorable(res)) await deps.put(path, res);
      } catch {
        // best-effort: cache-first stores it the first time the page asks for it
      }
    }),
  );
}
