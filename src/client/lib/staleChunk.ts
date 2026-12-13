import type { SafeStorage } from './storage';

/**
 * Recovery from a stale chunk after a deploy: an open tab, or an HTML still cached somewhere, names
 * build files the new deploy no longer has (the server answers those with 404, worker/assets.ts).
 * The page reloads itself once to get the new HTML. A sessionStorage flag allows one such reload
 * until the app has booted and run a while (`settleBoot`), so a chunk that keeps failing can never
 * loop; it then shows its own load error instead.
 */
export const STALE_RELOAD_KEY = 'nullChat.staleReload';

/** How long a booted app runs before another automatic reload is allowed (a lazy chunk of the opening page fails well within it). */
export const BOOT_SETTLE_MS = 10_000;

/** The page window's hook the guard asks about a failed lazy chunk (`noteChunkFailure`). */
export const SPECULATIVE_CHUNK_HOOK = '__nullChatSpeculativeChunk';

/**
 * The guard, as the body of a function of `w` (the window). It runs inline in index.html, before the
 * entry module, so it also hears the entry script fail: a capture listener for `error` on a build
 * `<script>` of this site (same origin as the page, under /assets/: a 404, or HTML served as a
 * script; a reload cannot bring back another origin's script), and Vite's `vite:preloadError` for a
 * lazy chunk. That one is decided a task later, once the failed import's own handlers have run: a chunk
 * only fetched ahead of need that no page waits for (the shell's idle prefetch; lazyPage tells the app's
 * hook) is no reason to reload a working app, and the page asks for it again when it opens. It is never
 * prevented, so the failure always reaches the page too (the admin page's "โหลดไม่สำเร็จ"). Without
 * storage it never reloads: it could not stop a loop. Plain ES5 on purpose: it is not bundled.
 */
export const STALE_GUARD_BODY = `
  var KEY = ${JSON.stringify(STALE_RELOAD_KEY)};
  function reloadOnce() {
    try {
      if (w.sessionStorage.getItem(KEY)) return false;
      w.sessionStorage.setItem(KEY, "1");
    } catch (e) {
      return false;
    }
    w.location.reload();
    return true;
  }
  w.addEventListener("error", function (e) {
    var t = e.target;
    if (!t || t.tagName !== "SCRIPT" || !t.src) return;
    try {
      var u = new URL(t.src, w.location.href);
      if (u.origin !== new URL(w.location.href).origin || u.pathname.indexOf("/assets/") !== 0) return;
    } catch (e2) {
      return;
    }
    reloadOnce();
  }, true);
  w.addEventListener("vite:preloadError", function (e) {
    var err = e.payload;
    w.setTimeout(function () {
      var speculative = w[${JSON.stringify(SPECULATIVE_CHUNK_HOOK)}];
      if (typeof speculative === "function" && speculative(err)) return;
      reloadOnce();
    }, 0);
  });
`;

/** The inline script itself. */
export const STALE_GUARD_SCRIPT = `(function (w) {${STALE_GUARD_BODY}})(window);`;

/**
 * Puts the guard into the page, ahead of the entry module script: right after `<meta charset>` (which
 * must stay in the first bytes), else before the first module script, else at the end of <head>.
 * vite.config.ts calls it after Vite's own HTML processing, so nothing moves it.
 */
export function injectStaleGuard(html: string): string {
  const tag = `<script data-stale-chunk-guard>${STALE_GUARD_SCRIPT}</script>`;
  const charset = /<meta\s+charset[^>]*>/i.exec(html);
  if (charset) {
    const at = charset.index + charset[0].length;
    return `${html.slice(0, at)}\n    ${tag}${html.slice(at)}`;
  }
  const entry = html.indexOf('<script type="module"');
  if (entry !== -1) return `${html.slice(0, entry)}${tag}\n    ${html.slice(entry)}`;
  return html.replace('</head>', `${tag}\n  </head>`);
}

const aheadOnly = new WeakSet<object>();
const waitedFor = new WeakSet<object>();

/** Whether a failed chunk's error was only ever one of a fetch ahead of need (the guard's hook). */
function speculativeFailure(err: unknown): boolean {
  return typeof err === 'object' && err !== null && aheadOnly.has(err) && !waitedFor.has(err);
}

/**
 * A lazy chunk failed (lazyPage, as the import's error reaches it): `waited` when a page was rendering
 * it, else it was only fetched ahead of need, which the guard does not reload for. Pages that share a
 * chunk all tell theirs; one that waited for it wins. Runs before the guard decides (a task later).
 */
export function noteChunkFailure(err: unknown, waited: boolean): void {
  if (typeof err !== 'object' || err === null) return;
  (waited ? waitedFor : aheadOnly).add(err);
  (window as unknown as Record<string, unknown>)[SPECULATIVE_CHUNK_HOOK] = speculativeFailure;
}

/** Called once the app has rendered: after BOOT_SETTLE_MS, a later stale chunk may reload again. */
export function settleBoot(storage: SafeStorage): void {
  setTimeout(() => {
    try {
      storage.removeItem(STALE_RELOAD_KEY);
    } catch {
      // storage refused: the flag stays, and the next stale chunk shows its error instead
    }
  }, BOOT_SETTLE_MS);
}
