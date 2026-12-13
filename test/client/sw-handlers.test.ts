import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  badgeOf,
  cacheFirst,
  clickTarget,
  fallbackNotification,
  isStorable,
  networkFirstShell,
  openMessageTarget,
  precacheShell,
  routeFor,
  sameOriginPath,
  SHELL_NETWORK_TIMEOUT_MS,
  shellCacheName,
  staleCaches,
  toNotification,
  type CacheFirstDeps,
  type ShellManifest,
} from '@/sw/handlers';

const payload = (over: Record<string, unknown> = {}) => ({
  web_push: 8030,
  notification: { title: 'Mint', body: 'hello there', navigate: '/r/room-1', tag: 'room-1' },
  app_badge: 3,
  data: { kind: 'message.created', roomId: 'room-1', messageId: 'm-1' },
  ...over,
});

describe('toNotification', () => {
  it('keeps tag=roomId, renotify, body and navigate from a declarative payload', () => {
    const n = toNotification(payload());
    expect(n?.title).toBe('Mint');
    expect(n?.options.body).toBe('hello there');
    expect(n?.options.tag).toBe('room-1');
    expect((n?.options as { renotify?: boolean }).renotify).toBe(true);
    expect(n?.options.data).toMatchObject({ navigate: '/r/room-1', roomId: 'room-1', messageId: 'm-1', kind: 'message.created' });
  });

  it.each([null, undefined, 42, 'x', [], {}, { notification: null }, { notification: { title: '' , tag: 't'} }, { notification: { title: 'a' } }])(
    'returns null for junk %#',
    (junk) => expect(toNotification(junk)).toBeNull(),
  );

  it('fallback is a generic Null[Chat] notification that goes home', () => {
    const f = fallbackNotification();
    expect(f.title).toBe('Null[Chat]');
    expect(clickTarget(f.options.data)).toBe('/');
  });
});

describe('badgeOf', () => {
  it('accepts only non-negative integers', () => {
    expect(badgeOf(payload({ app_badge: 0 }))).toBe(0);
    expect(badgeOf(payload({ app_badge: 7 }))).toBe(7);
    for (const bad of [-1, 1.5, NaN, Infinity, '3', null, undefined]) expect(badgeOf(payload({ app_badge: bad }))).toBeNull();
    expect(badgeOf(null)).toBeNull();
    expect(badgeOf('junk')).toBeNull();
  });
});

describe('clickTarget', () => {
  it('only allows same-origin paths', () => {
    expect(clickTarget({ navigate: '/r/abc' })).toBe('/r/abc');
    expect(clickTarget({ navigate: '/activity' })).toBe('/activity');
    expect(clickTarget({ navigate: '/' })).toBe('/');
    for (const bad of ['//evil.com', 'https://evil.com/x', 'javascript:alert(1)', '/\\evil.com', '\\\\evil.com', '/r/a\\b', 'r/abc', '', '/\t/evil.com', '/\n/evil.com', 42, null, undefined, {}]) {
      expect(clickTarget({ navigate: bad })).toBe('/');
    }
    expect(clickTarget(null)).toBe('/');
    expect(clickTarget('/r/a')).toBe('/');
  });
  it('sameOriginPath validates a bare string', () => {
    expect(sameOriginPath('/more/admin')).toBe('/more/admin');
    expect(sameOriginPath('//x')).toBe('/');
  });
});

describe('openMessageTarget', () => {
  it('reads {t:"open", url} and nothing else', () => {
    expect(openMessageTarget({ t: 'open', url: '/r/a' })).toBe('/r/a');
    expect(openMessageTarget({ t: 'open', url: '//evil.com' })).toBe('/');
    expect(openMessageTarget({ t: 'other', url: '/r/a' })).toBeNull();
    expect(openMessageTarget(null)).toBeNull();
    expect(openMessageTarget('x')).toBeNull();
  });
});

// ---- The offline app shell (Task 24, R82) ----

const ORIGIN = 'https://chatbynull.site';
const at = (path: string) => new URL(path, ORIGIN);
const route = (path: string, mode: RequestMode = 'cors', method = 'GET') => routeFor(at(path), mode, method, ORIGIN);

/** A fetched response: `type` and `redirected` are read-only on a constructed one, so set them here. */
function res(body: BodyInit | null = 'x', init: { status?: number; type?: ResponseType; redirected?: boolean; headers?: Record<string, string> } = {}): Response {
  const r = new Response(body, { status: init.status ?? 200, headers: init.headers });
  Object.defineProperty(r, 'type', { value: init.type ?? 'basic' });
  Object.defineProperty(r, 'redirected', { value: init.redirected ?? false });
  return r;
}

describe('routeFor', () => {
  it('a navigation is network-first-shell', () => {
    for (const path of ['/', '/r/room-1', '/activity', '/more/admin', '/?x=1']) expect(route(path, 'navigate')).toBe('network-first-shell');
  });

  it('/assets/*, /fonts/*, /icons/* and the manifest are cache-first', () => {
    for (const path of ['/assets/index-DlnIxGl7.js', '/assets/index-Bx5oAGjq.css', '/fonts/ekkamai-vibe/EkkamaiVibe-Regular.ttf', '/icons/icon-192.png', '/manifest.webmanifest']) {
      for (const mode of ['cors', 'no-cors', 'same-origin'] as const) expect(route(path, mode)).toBe('cache-first');
    }
  });

  it('/sw.js, another origin, a non-GET and any other same-origin path are network-only', () => {
    expect(route('/sw.js')).toBe('network-only');
    expect(route('/sw.js', 'navigate')).toBe('network-only');
    expect(routeFor(new URL('https://evil.example/assets/x.js'), 'cors', 'GET', ORIGIN)).toBe('network-only');
    expect(routeFor(new URL('https://evil.example/'), 'navigate', 'GET', ORIGIN)).toBe('network-only');
    expect(routeFor(new URL('http://chatbynull.site/assets/x.js'), 'cors', 'GET', ORIGIN)).toBe('network-only');
    for (const method of ['POST', 'PUT', 'DELETE', 'HEAD']) {
      expect(route('/assets/x.js', 'cors', method)).toBe('network-only');
      expect(route('/', 'navigate', method)).toBe('network-only');
    }
    for (const path of ['/', '/index.html', '/favicon.ico', '/robots.txt', '/assets', '/fonts', '/assetsx/a.js', '/r/room-1']) expect(route(path)).toBe('network-only');
  });

  it('no /api path is ever anything but network-only, a navigation included', () => {
    const paths = [
      '/api',
      '/api/',
      '/api/me',
      '/api/socket',
      '/api/rooms',
      '/api/files/x',
      '/api/files/x/thumb',
      '/api/files/x?download=1',
      '/api/avatars/u-1',
      '/api/files/preview-1',
      '/assets/../api/files/x',
      '/assets/%2e%2e/api/files/x/thumb',
      '/fonts/../api/me',
    ];
    for (const path of paths) {
      for (const mode of ['navigate', 'cors', 'no-cors', 'same-origin'] as const) {
        for (const method of ['GET', 'POST']) expect(route(path, mode, method), `${method} ${mode} ${path}`).toBe('network-only');
      }
    }
  });
});

describe('isStorable', () => {
  it('only a 200, same-origin, unredirected, cacheable, non-HTML response', () => {
    expect(isStorable(res('x', { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'public, max-age=0, must-revalidate' } }))).toBe(true);
    expect(isStorable(res('x', { headers: { 'Content-Type': 'font/ttf' } }))).toBe(true);
    expect(isStorable(res('x', { status: 404 }))).toBe(false);
    expect(isStorable(res('x', { status: 206 }))).toBe(false);
    expect(isStorable(res('x', { status: 500 }))).toBe(false);
    expect(isStorable(res('x', { type: 'cors' }))).toBe(false);
    expect(isStorable(res('x', { type: 'opaque' }))).toBe(false);
    expect(isStorable(res('x', { redirected: true }))).toBe(false);
    expect(isStorable(res('x', { headers: { 'Cache-Control': 'no-store' } }))).toBe(false);
    expect(isStorable(res('x', { headers: { 'Cache-Control': 'max-age=0, No-Store' } }))).toBe(false);
    expect(isStorable(res('x', { headers: { 'Cache-Control': 'private, immutable' } }))).toBe(false);
    // The SPA fallback answers a missing static file with index.html and 200: never stored.
    expect(isStorable(res('<!doctype html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))).toBe(false);
  });
});

describe('networkFirstShell', () => {
  afterEach(() => vi.useRealTimers());

  const timers = { set: (fn: () => void, ms: number) => setTimeout(fn, ms), clear: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>) };
  const nav = () => new Request(`${ORIGIN}/r/room-1`);
  const shell = () => res('<!doctype html><title>shell</title>', { headers: { 'Content-Type': 'text/html' } });
  const later = <T,>(ms: number, value: () => T | Promise<T>) => new Promise<T>((resolve, reject) => setTimeout(() => Promise.resolve().then(value).then(resolve, reject), ms));

  it('the network answer wins when it comes in time, and the timer is cleared', async () => {
    vi.useFakeTimers();
    const network = res('fresh', { headers: { 'Content-Type': 'text/html' } });
    const cachedShell = vi.fn(async () => shell());
    const out = networkFirstShell(nav(), { fetch: () => later(2_000, () => network), cachedShell, timers });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await out).toBe(network);
    expect(cachedShell).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a network answer under 500 wins (a 404 too)', async () => {
    const notFound = res('nope', { status: 404 });
    expect(await networkFirstShell(nav(), { fetch: async () => notFound, cachedShell: async () => shell(), timers })).toBe(notFound);
  });

  it('a slow network gets the cached shell at 3 s, and its late failure is no unhandled rejection', async () => {
    vi.useFakeTimers();
    expect(SHELL_NETWORK_TIMEOUT_MS).toBe(3_000);
    const cached = shell();
    let settled = false;
    const out = networkFirstShell(nav(), {
      fetch: () => later(10_000, () => Promise.reject(new TypeError('Failed to fetch'))),
      cachedShell: async () => cached,
      timers,
    }).finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(SHELL_NETWORK_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await out).toBe(cached);
    await vi.advanceTimersByTimeAsync(10_000);
  });

  it('an opaqueredirect (status 0, the server redirected the navigation) passes through unchanged', async () => {
    // A navigation's fetch does not follow redirects: the browser follows this answer itself.
    const redirect = res(null, { type: 'opaqueredirect' });
    Object.defineProperty(redirect, 'status', { value: 0 });
    const cachedShell = vi.fn(async () => shell());
    expect(await networkFirstShell(nav(), { fetch: async () => redirect, cachedShell, timers })).toBe(redirect);
    expect(cachedShell).not.toHaveBeenCalled();
  });

  it('a network error gets the cached shell', async () => {
    const cached = shell();
    expect(await networkFirstShell(nav(), { fetch: () => Promise.reject(new TypeError('offline')), cachedShell: async () => cached, timers })).toBe(cached);
  });

  it('a status of 500 or more gets the cached shell', async () => {
    for (const status of [500, 502, 503]) {
      const cached = shell();
      expect(await networkFirstShell(nav(), { fetch: async () => res('down', { status }), cachedShell: async () => cached, timers })).toBe(cached);
    }
  });

  it('without a cached shell, the network outcome as it is', async () => {
    const offline = new TypeError('offline');
    await expect(networkFirstShell(nav(), { fetch: () => Promise.reject(offline), cachedShell: async () => undefined, timers })).rejects.toBe(offline);
    const down = res('down', { status: 503 });
    expect(await networkFirstShell(nav(), { fetch: async () => down, cachedShell: async () => undefined, timers })).toBe(down);
    // A cache that cannot be read counts as no cache.
    expect(await networkFirstShell(nav(), { fetch: async () => down, cachedShell: () => Promise.reject(new Error('broken')), timers })).toBe(down);
  });

  it('without a cached shell, a slow network is waited for', async () => {
    vi.useFakeTimers();
    const slow = res('slow');
    let settled = false;
    const out = networkFirstShell(nav(), { fetch: () => later(8_000, () => slow), cachedShell: async () => undefined, timers }).finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(SHELL_NETWORK_TIMEOUT_MS);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await out).toBe(slow);
  });
});

describe('cacheFirst', () => {
  const asset = () => new Request(`${ORIGIN}/assets/Viewer-xkR4uZ9l.js`);
  const deps = (over: Partial<Omit<CacheFirstDeps, 'keep'>> = {}) => ({
    match: vi.fn<CacheFirstDeps['match']>(over.match ?? (async () => undefined)),
    fetch: vi.fn<CacheFirstDeps['fetch']>(over.fetch ?? (async () => res('fresh', { headers: { 'Content-Type': 'text/javascript' } }))),
    put: vi.fn<CacheFirstDeps['put']>(over.put ?? (async () => undefined)),
    keep: vi.fn<CacheFirstDeps['keep']>(),
  });

  it('a hit comes from the cache, without the network', async () => {
    const hit = res('cached');
    const d = deps({ match: async () => hit });
    expect(await cacheFirst(asset(), d)).toBe(hit);
    expect(d.match).toHaveBeenCalledWith(`${ORIGIN}/assets/Viewer-xkR4uZ9l.js`);
    expect(d.fetch).not.toHaveBeenCalled();
    expect(d.put).not.toHaveBeenCalled();
  });

  it('a miss goes to the network and stores a 200 basic response', async () => {
    const fresh = res('fresh-bytes', { headers: { 'Content-Type': 'text/javascript' } });
    const d = deps({ fetch: async () => fresh });
    const out = await cacheFirst(asset(), d);
    expect(out).toBe(fresh);
    expect(await out.text()).toBe('fresh-bytes');
    expect(d.put).toHaveBeenCalledTimes(1);
    const [url, stored] = d.put.mock.calls[0]!;
    expect(url).toBe(`${ORIGIN}/assets/Viewer-xkR4uZ9l.js`);
    expect(stored).not.toBe(fresh);
    expect(await stored.text()).toBe('fresh-bytes');
    expect(d.keep).toHaveBeenCalledTimes(1);
    await d.keep.mock.calls[0]![0];
  });

  it('a 404 (a chunk the deploy no longer has) passes through and is not stored', async () => {
    const missing = res('Not found', { status: 404, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
    const d = deps({ fetch: async () => missing });
    expect(await cacheFirst(asset(), d)).toBe(missing);
    expect(d.put).not.toHaveBeenCalled();
  });

  it('a response it may not keep passes through unstored', async () => {
    for (const r of [res('x', { redirected: true }), res('x', { headers: { 'Cache-Control': 'no-store' } }), res('<html>', { headers: { 'Content-Type': 'text/html' } })]) {
      const d = deps({ fetch: async () => r });
      expect(await cacheFirst(asset(), d)).toBe(r);
      expect(d.put).not.toHaveBeenCalled();
    }
  });

  it('a network failure stays a failure (the stale-chunk guard sees the script fail)', async () => {
    const offline = new TypeError('Failed to fetch');
    const d = deps({ fetch: () => Promise.reject(offline) });
    await expect(cacheFirst(asset(), d)).rejects.toBe(offline);
    expect(d.put).not.toHaveBeenCalled();
  });

  it('a failed store does not fail the response', async () => {
    const d = deps({ put: () => Promise.reject(new Error('quota')) });
    const out = await cacheFirst(asset(), d);
    expect(out.status).toBe(200);
    await expect(d.keep.mock.calls[0]![0]).resolves.toBeUndefined();
  });
});

describe('precacheShell', () => {
  const html = '<!doctype html><script type="module" crossorigin src="/assets/index-A.js"></script><link rel="stylesheet" href="/assets/index-B.css">';
  const manifest: ShellManifest = {
    version: '0123456789abcdef',
    required: ['/', '/assets/index-A.js', '/assets/index-B.css', '/assets/Viewer-C.js'],
    optional: ['/fonts/f/Regular.ttf', '/icons/icon-192.png', '/manifest.webmanifest'],
    entryAssets: ['/assets/index-A.js', '/assets/index-B.css'],
  };
  type Answer = Response | Error;
  const server = (over: Record<string, () => Answer> = {}) => {
    const answers: Record<string, () => Answer> = {
      '/': () => res(html, { headers: { 'Content-Type': 'text/html' } }),
      '/assets/index-A.js': () => res('a', { headers: { 'Content-Type': 'text/javascript' } }),
      '/assets/index-B.css': () => res('b', { headers: { 'Content-Type': 'text/css' } }),
      '/assets/Viewer-C.js': () => res('c', { headers: { 'Content-Type': 'text/javascript' } }),
      '/fonts/f/Regular.ttf': () => res('f', { headers: { 'Content-Type': 'font/ttf' } }),
      '/icons/icon-192.png': () => res('i', { headers: { 'Content-Type': 'image/png' } }),
      '/manifest.webmanifest': () => res('{}', { headers: { 'Content-Type': 'application/manifest+json' } }),
      ...over,
    };
    const stored = new Map<string, Response>();
    const modes = new Map<string, RequestCache>();
    return {
      stored,
      modes,
      deps: {
        fetch: async (path: string, cache: RequestCache) => {
          modes.set(path, cache);
          const a = answers[path]?.() ?? res('Not found', { status: 404 });
          if (a instanceof Error) throw a;
          return a;
        },
        put: async (path: string, r: Response) => void stored.set(path, r),
      },
    };
  };

  it('stores / and every asset, then the best-effort files; / bypasses the HTTP cache', async () => {
    const s = server();
    await precacheShell(manifest, s.deps);
    expect([...s.stored.keys()].sort()).toEqual([...manifest.required, ...manifest.optional].sort());
    expect(s.modes.get('/')).toBe('reload');
    expect(await s.stored.get('/')!.text()).toBe(html);
    expect(await s.stored.get('/assets/Viewer-C.js')!.text()).toBe('c');
  });

  it('a redirected / is stored as a plain copy (Safari refuses a redirected navigation answer)', async () => {
    const s = server({ '/': () => res(html, { redirected: true, headers: { 'Content-Type': 'text/html; charset=utf-8' } }) });
    await precacheShell(manifest, s.deps);
    const stored = s.stored.get('/')!;
    expect(stored.redirected).toBe(false);
    expect(stored.status).toBe(200);
    expect(stored.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(await stored.text()).toBe(html);
  });

  it('/ is stored with only the headers the page needs: never the encoding or length of bytes it no longer has', async () => {
    const s = server({
      '/': () =>
        res(html, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            // As Cloudflare serves it: compressed on the wire, the body read back decoded.
            'Content-Encoding': 'br',
            'Content-Length': '123',
            ETag: '"abc"',
            'Cache-Control': 'public, max-age=0, must-revalidate',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'same-origin',
            'Content-Security-Policy': "default-src 'self'",
          },
        }),
    });
    await precacheShell(manifest, s.deps);
    const stored = s.stored.get('/')!;
    expect(Object.fromEntries([...stored.headers].map(([name, value]) => [name.toLowerCase(), value]))).toEqual({
      'content-type': 'text/html; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      'content-security-policy': "default-src 'self'",
    });
    expect(await stored.text()).toBe(html);
  });

  it('fails, storing nothing, when / is from another deploy (it lacks an entry asset)', async () => {
    const s = server({ '/': () => res(html.replace('index-A.js', 'index-Z.js'), { headers: { 'Content-Type': 'text/html' } }) });
    await expect(precacheShell(manifest, s.deps)).rejects.toThrow();
    expect(s.stored.size).toBe(0);
  });

  it('fails, storing nothing, when / or a required asset does not come', async () => {
    const cases: Record<string, () => Answer>[] = [
      { '/': () => res('down', { status: 503 }) },
      { '/': () => new TypeError('offline') },
      { '/assets/Viewer-C.js': () => res('Not found', { status: 404 }) },
      { '/assets/Viewer-C.js': () => new TypeError('offline') },
      { '/assets/index-A.js': () => res(html, { headers: { 'Content-Type': 'text/html' } }) },
    ];
    for (const over of cases) {
      const s = server(over);
      await expect(precacheShell(manifest, s.deps)).rejects.toBeTruthy();
      expect(s.stored.size).toBe(0);
    }
  });

  it('fails when storing a required file fails, before any best-effort file', async () => {
    const s = server();
    const quota = new Error('QuotaExceededError');
    const put = s.deps.put;
    s.deps.put = async (path: string, r: Response) => {
      if (path === '/assets/Viewer-C.js') throw quota;
      return put(path, r);
    };
    await expect(precacheShell(manifest, s.deps)).rejects.toBe(quota);
    for (const path of manifest.optional) expect(s.modes.has(path), path).toBe(false);
  });

  it('a best-effort file that fails is skipped', async () => {
    const s = server({ '/fonts/f/Regular.ttf': () => new TypeError('offline'), '/icons/icon-192.png': () => res('Not found', { status: 404 }) });
    await precacheShell(manifest, s.deps);
    expect(s.stored.has('/fonts/f/Regular.ttf')).toBe(false);
    expect(s.stored.has('/icons/icon-192.png')).toBe(false);
    expect(s.stored.has('/manifest.webmanifest')).toBe(true);
    expect(s.stored.has('/assets/Viewer-C.js')).toBe(true);
  });
});

describe('activate cleanup', () => {
  it('names the cache after the version and deletes every other cache', () => {
    expect(shellCacheName('0123456789abcdef')).toBe('nullchat-shell-0123456789abcdef');
    const current = shellCacheName('new');
    expect(staleCaches(['nullchat-shell-old', current, 'nullchat-shell-older', 'something-else'], current)).toEqual(['nullchat-shell-old', 'nullchat-shell-older', 'something-else']);
    expect(staleCaches([current], current)).toEqual([]);
    expect(staleCaches([], current)).toEqual([]);
  });
});
