import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOOT_SETTLE_MS,
  injectStaleGuard,
  noteChunkFailure,
  settleBoot,
  SPECULATIVE_CHUNK_HOOK,
  STALE_GUARD_BODY,
  STALE_GUARD_SCRIPT,
  STALE_RELOAD_KEY,
} from '@/client/lib/staleChunk';
import type { SafeStorage } from '@/client/lib/storage';

function memoryStorage(): SafeStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

/**
 * Runs the guard as index.html does, over this test window's events, with its own storage and a
 * reload spy. Returns the spy and a way to take its listeners off again.
 */
function install(storage: SafeStorage | (() => never)) {
  const reload = vi.fn();
  const added: [string, EventListener, boolean | undefined][] = [];
  const w = {
    get sessionStorage() {
      return typeof storage === 'function' ? storage() : storage;
    },
    location: { href: 'https://chat.test/', reload },
    addEventListener: (type: string, fn: EventListener, capture?: boolean) => {
      added.push([type, fn, capture]);
      window.addEventListener(type, fn, capture);
    },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    // The app's hook lives on the page window.
    get [SPECULATIVE_CHUNK_HOOK]() {
      return (window as unknown as Record<string, unknown>)[SPECULATIVE_CHUNK_HOOK];
    },
  };
  new Function('w', STALE_GUARD_BODY)(w);
  return { reload, remove: () => added.forEach(([t, fn, c]) => window.removeEventListener(t, fn, c)) };
}

/**
 * A build script that failed to load (a 404 for an old chunk). Error events on elements don't bubble,
 * so only a capture listener on the window hears it. (A type the test DOM never fetches.)
 */
function failScript(src: string) {
  const s = document.createElement('script');
  s.type = 'text/x-not-fetched';
  s.src = src;
  document.head.append(s);
  s.dispatchEvent(new Event('error'));
  s.remove();
}

/** Vite's event for a lazy chunk that failed, carrying the import's error. */
const preloadError = (payload: unknown = new TypeError('Failed to fetch dynamically imported module')) => {
  const e = Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload });
  window.dispatchEvent(e);
  return e;
};
/** The guard decides on a lazy chunk a task after its event. */
const decided = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('stale chunk guard (inline in index.html)', () => {
  let cleanup: (() => void) | undefined;
  afterEach(() => cleanup?.());

  it('reloads once when a build script fails to load, never twice in a row', () => {
    const storage = memoryStorage();
    const g = install(storage);
    cleanup = g.remove;
    failScript('https://chat.test/assets/index-OLD.js');
    expect(g.reload).toHaveBeenCalledTimes(1);
    expect(storage.data.get(STALE_RELOAD_KEY)).toBeTruthy();
    // The reloaded page fails again before booting: no loop.
    failScript('https://chat.test/assets/index-OLD.js');
    expect(g.reload).toHaveBeenCalledTimes(1);
  });

  it('a lazy chunk (vite:preloadError) reloads once, a moment later; the error always goes on to the page', async () => {
    const g = install(memoryStorage());
    cleanup = g.remove;
    // Not prevented: the import still fails for whoever waits for it (the admin page's "โหลดไม่สำเร็จ").
    expect(preloadError().defaultPrevented).toBe(false);
    expect(g.reload).not.toHaveBeenCalled();
    await decided();
    expect(g.reload).toHaveBeenCalledTimes(1);
    // Already reloaded: never twice in a row.
    preloadError();
    await decided();
    expect(g.reload).toHaveBeenCalledTimes(1);
  });

  it('a chunk only fetched ahead of need (the idle prefetch) that no page waits for: no reload, and the one reload stays', async () => {
    const storage = memoryStorage();
    const g = install(storage);
    cleanup = g.remove;
    const ahead = new TypeError('Failed to fetch dynamically imported module');
    preloadError(ahead);
    noteChunkFailure(ahead, false); // lazyPage, as the failed import reaches it
    await decided();
    expect(g.reload).not.toHaveBeenCalled();
    expect(storage.data.has(STALE_RELOAD_KEY)).toBe(false);
    // A page waits for it (alone, or with pages only prefetched from the same chunk): a stale chunk, so reload.
    const needed = new TypeError('Failed to fetch dynamically imported module');
    preloadError(needed);
    noteChunkFailure(needed, false);
    noteChunkFailure(needed, true);
    await decided();
    expect(g.reload).toHaveBeenCalledTimes(1);
  });

  it('a lazy chunk the app says nothing about (the viewer, the admin panel) reloads as before', async () => {
    const g = install(memoryStorage());
    cleanup = g.remove;
    preloadError(new TypeError('Failed to fetch dynamically imported module'));
    await decided();
    expect(g.reload).toHaveBeenCalledTimes(1);
  });

  it('ignores scripts that are not build files', () => {
    const g = install(memoryStorage());
    cleanup = g.remove;
    failScript('https://chat.test/src/client/main.tsx');
    expect(g.reload).not.toHaveBeenCalled();
  });

  it('ignores a script of another origin, even one under /assets/ (a reload cannot bring it back)', () => {
    const storage = memoryStorage();
    const g = install(storage);
    cleanup = g.remove;
    failScript('https://cdn.example/assets/index-OLD.js');
    failScript('http://chat.test/assets/index-OLD.js');
    failScript('https://chat.test:8443/assets/index-OLD.js');
    expect(g.reload).not.toHaveBeenCalled();
    // Its one reload is still there for a build file of this page's own origin.
    expect(storage.data.has(STALE_RELOAD_KEY)).toBe(false);
    failScript('https://chat.test/assets/index-OLD.js');
    expect(g.reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads without storage to remember it by (it could not stop a loop)', async () => {
    const g = install(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    cleanup = g.remove;
    failScript('https://chat.test/assets/index-OLD.js');
    expect(preloadError().defaultPrevented).toBe(false);
    await decided();
    expect(g.reload).not.toHaveBeenCalled();
  });

  it('the inline script runs the same body on the page window', () => {
    expect(STALE_GUARD_SCRIPT).toContain(STALE_GUARD_BODY);
    expect(STALE_GUARD_SCRIPT.trim().endsWith('(window);')).toBe(true);
  });
});

describe('injectStaleGuard (vite.config.ts, after Vite has processed the HTML)', () => {
  it('goes right after <meta charset>, ahead of the entry module script', () => {
    const html = '<head><meta charset="UTF-8" /><style>x</style><script type="module" crossorigin src="/assets/index-A.js"></script></head><body></body>';
    const out = injectStaleGuard(html);
    const guard = out.indexOf('data-stale-chunk-guard');
    expect(guard).toBeGreaterThan(out.indexOf('<meta charset'));
    expect(guard).toBeLessThan(out.indexOf('<style>'));
    expect(guard).toBeLessThan(out.indexOf('<script type="module"'));
    expect(out).toContain(STALE_GUARD_SCRIPT);
  });

  it('without a charset meta: before the first module script, or else closing the head', () => {
    const withEntry = injectStaleGuard('<head><script type="module" src="/assets/a.js"></script></head>');
    expect(withEntry.indexOf('data-stale-chunk-guard')).toBeLessThan(withEntry.indexOf('<script type="module"'));
    const bare = injectStaleGuard('<head><title>x</title></head><body></body>');
    expect(bare.indexOf('data-stale-chunk-guard')).toBeLessThan(bare.indexOf('</head>'));
  });
});

describe('settleBoot', () => {
  it('clears the flag once the booted app has run a while, so a later stale chunk can reload again', () => {
    vi.useFakeTimers();
    try {
      const storage = memoryStorage();
      storage.setItem(STALE_RELOAD_KEY, '1');
      settleBoot(storage);
      vi.advanceTimersByTime(BOOT_SETTLE_MS - 1);
      // A lazy chunk of the opening page failing right after the reload must not reload again.
      expect(storage.getItem(STALE_RELOAD_KEY)).toBe('1');
      vi.advanceTimersByTime(1);
      expect(storage.getItem(STALE_RELOAD_KEY)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
