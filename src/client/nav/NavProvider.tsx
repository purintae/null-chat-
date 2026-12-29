import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { openMessageTarget } from '@/sw/handlers';
import { parsePath, toPath, type Route, type Tab } from './routes';
import * as model from './stack';
import type { NavDir, NavState } from './stack';

export interface Nav {
  /** The screen on top: the top stacked page, or the tab root when the stack is empty. */
  route: Route;
  tab: Tab;
  /** Stacked pages over the tab root (the tab bar shows only at 0). */
  depth: number;
  /** The bottom page of the stack (the one opened from the tab's list), null on a tab root. */
  first: Route | null;
  /**
   * The screen under the top page (another page or the tab root), null on a tab root. Lets a page
   * go back to a screen instead of stacking it again (the friend page's "แชท" from that room).
   */
  below: Route | null;
  /**
   * Whether the desktop rules apply (desktop spec 6): a wide window with the signed-in shell on screen
   * (LayoutNav). The screens before sign-in keep the phone's rules and look at any width (spec 8).
   */
  wide: boolean;
  /** Opens r over the current screen. Wide: a room on the chats tab, any other page in place of the open one. */
  push(r: Route): void;
  /** Closes the top page, or goes from another tab's root to chats. Never leaves the app. */
  back(): void;
  /**
   * A transient layer can consume system Back without leaving the underlying page. Layers stack: the last one
   * registered goes first, and what this gives back takes that one away, whatever lies over it.
   */
  interceptBack?(handler: () => void): () => void;
  /**
   * `handler` hears of a notification that opened the room on screen: no screen changes then, which would tell the
   * room of it. `r` is where the notification leads. What this gives back ends that.
   */
  onRoomReopened?(handler: (r: Route) => void): () => void;
  /** Goes to a tab's root: only from a tab root on the phone, from anywhere (closing the page) when wide. */
  switchTab(t: Tab): void;
  /**
   * Swaps the top page for r without a new history entry; on a tab root it opens r like push.
   * A tab route on a lone page over the chats root swaps that page for the tab's root.
   */
  replace(r: Route): void;
  /**
   * Starts over on r, as if the app had been opened at its URL (after signing in or out): the
   * whole stack goes, and so do its history entries, so back never returns to a screen of before.
   */
  reset(r: Route): void;
}

const NavContext = createContext<Nav | null>(null);
/** push for a page opened from inside an open page (NavFromPage); the provider's own push is from the list. */
const PushFromPage = createContext<((r: Route) => void) | null>(null);

/** history.state on entries we write: the historyIndex of the state that entry shows. */
const KEY = 'nullChatNav';
const entry = (idx: number) => ({ [KEY]: idx });
function entryIndex(state: unknown): number | null {
  const idx = typeof state === 'object' && state !== null ? (state as Record<string, unknown>)[KEY] : undefined;
  return typeof idx === 'number' ? idx : null;
}

/** Fallback that unblocks back() if a traversal's popstate never arrives (it always should). */
const TRAVERSAL_TIMEOUT_MS = 1000;

/** Bumps per view transition, so only the latest one clears the direction it set. */
let transitions = 0;

/**
 * Applies a state change inside a view transition when the browser has one and motion is allowed.
 * `data-nav-dir` on <html> tells the CSS (styles.css) which way the page slides; it is set before
 * the old view is captured and cleared when the transition ends.
 */
function animate(dir: NavDir, update: () => void) {
  if (typeof document.startViewTransition !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update();
    return;
  }
  const root = document.documentElement;
  const id = ++transitions;
  root.dataset.navDir = dir;
  const clear = () => {
    if (id === transitions) delete root.dataset.navDir;
  };
  void document.startViewTransition(() => flushSync(update)).finished.then(clear, clear);
}

/**
 * Tab + stack navigator on the History API (spec 5.3). Its own NavState is the source of truth
 * and is mirrored into history. back() only calls history.back(): system back, the in-page back
 * button and the iOS edge swipe all arrive as popstate and share one path.
 * back(), push() and switchTab() are ignored while a traversal is pending, and back() does
 * nothing on the chats root, so a double tap can never leave the app and no tap is lost under a back.
 * `initial` is read once, at mount.
 *
 * `wide` (the desktop layouts, desktop spec 6) changes only how push and switchTab move: a room
 * opens on the chats tab, a page swaps the open one instead of stacking, and a tab tap also closes
 * an open page. Then only a page stacked over the open one slides (navDirectionWide). back, replace, reset and popstate are the same in both. It may change while open
 * (the window resized): the state stays as it is and the next push or tab tap follows the new rule.
 */
export function NavProvider({ initial, wide, children }: { initial: Route; wide: boolean; children: ReactNode }) {
  const [boot] = useState(() => model.fromRoute(initial));
  const [state, setState] = useState(boot.state);
  const cur = useRef(state);
  // Read by the handlers below at the time of a tap, so a resize never rebuilds them or the state.
  const isWide = useRef(wide);
  isWide.current = wide;

  const api = useMemo(() => {
    const commit = (next: NavState, withTransition = true) => {
      if (next === cur.current) return;
      const dir = !withTransition ? null : isWide.current ? model.navDirectionWide(cur.current, next) : model.navDirection(cur.current, next);
      cur.current = next;
      // The transition calls back later (after the old view is captured), when another change may
      // have landed: it shows whatever is current then, never the state it was started for.
      if (dir) animate(dir, () => setState(cur.current));
      else setState(next);
    };
    const go = (next: NavState, how: 'push' | 'replace') => {
      if (next === cur.current) return;
      const path = toPath(model.top(next));
      if (how === 'push') history.pushState(entry(model.historyIndex(next)), '', path);
      else history.replaceState(entry(model.historyIndex(next)), '', path);
      commit(next);
    };
    // A history.back() still in flight. Repeat taps until its popstate are ignored: a double tap
    // would otherwise traverse twice and could go below the chats base, leaving the app.
    let pending: ReturnType<typeof setTimeout> | undefined;
    const traverseBack = () => {
      if (pending !== undefined) return;
      pending = setTimeout(() => (pending = undefined), TRAVERSAL_TIMEOUT_MS);
      history.back();
    };
    // On the chats root only system back (which never calls this) may leave the app.
    const back = () => {
      if (!model.back(cur.current).exit) traverseBack();
    };
    // The wide layouts: whatever history step leads from the current state to next (wideHistoryOp).
    const move = (next: NavState) => {
      if (next === cur.current) return;
      const op = model.wideHistoryOp(cur.current, next);
      if (op === 'rewrite') startOver(next);
      else go(next, op);
    };
    const toTab = (t: Tab) => {
      const s = cur.current;
      if (isWide.current) return move(model.switchTabWide(s, t));
      const next = model.switchTab(s, t);
      if (next === s) return;
      const op = model.historyOp(s.tab, t);
      // Back to chats: the popstate handler commits back(s) when the base entry is shown.
      if (op === 'back') traverseBack();
      else go(next, op);
    };
    const open = (r: Route, from: 'list' | 'page' = 'list') => {
      if (isWide.current) move(model.openWide(cur.current, r, from));
      else if (r.name === 'tab') toTab(r.tab);
      else go(model.push(cur.current, r), 'push');
    };
    // A tap while a traversal is in flight is ignored, as a back tap is: its entry would be written
    // under the traversal, whose popstate then undoes it (the tap lost, or a page left half-closed).
    const switchTab = (t: Tab) => {
      if (pending === undefined) toTab(t);
    };
    const push = (r: Route) => {
      if (pending === undefined) open(r);
    };
    const pushFromPage = (r: Route) => {
      if (pending === undefined) open(r, 'page');
    };
    const replace = (r: Route) => {
      const s = cur.current;
      // On a tab root a tab route is a tab switch (its own history rule) and a page opens like push.
      // (Code calls replace, not a tap: it is not held back.)
      if (!s.stack.length) return open(r);
      // Over a stack the top entry is swapped in place: the new state has the same history index.
      go(model.replace(s, r), 'replace');
    };
    // History shows exactly this state: the chats base, then one entry per screen above it.
    const rewrite = (s: NavState) => {
      const seed = model.seedOf(s);
      history.replaceState(entry(0), '', seed[0]);
      seed.slice(1).forEach((path, i) => history.pushState(entry(i + 1), '', path));
    };
    // A walk back to the base (startOver's), still in flight: its popstate rewrites history, nothing more.
    let resetting = false;
    // Shows next and makes history exactly seedOf(next). The new screen shows at once (no slide: it
    // is a new start, not a step), and the entries over the base go: walking back first means none
    // of them is left under the new state. Back taps in the meantime are ignored, as during any traversal.
    const startOver = (next: NavState) => {
      const s = cur.current;
      commit(next, false);
      // A walk already on its way (a tab on the rail, then its avatar, before the popstate): no second
      // one. Its popstate rewrites history to whatever is current then, which is now next.
      if (resetting) return;
      const above = model.historyIndex(s);
      if (above === 0) return rewrite(next);
      clearTimeout(pending);
      // The same fallback as a back tap's: if the walk's popstate never comes, the next one (the
      // person's own back) is not taken for it and swallowed.
      pending = setTimeout(() => {
        pending = undefined;
        resetting = false;
      }, TRAVERSAL_TIMEOUT_MS);
      resetting = true;
      history.go(-above);
    };
    const reset = (r: Route) => {
      const next = model.fromRoute(r).state;
      if (!model.sameScreens(next, cur.current)) startOver(next);
    };
    let layers: { close(): void }[] = [];
    const interceptBack = (close: () => void) => {
      const layer = { close };
      layers.push(layer);
      return () => void (layers = layers.filter((l) => l !== layer));
    };
    // Told, not kept in the state: only the room hears of it, and nothing is drawn again for it.
    const reopened = new Set<(r: Route) => void>();
    const onRoomReopened = (handler: (r: Route) => void) => {
      reopened.add(handler);
      return () => void reopened.delete(handler);
    };
    const openFromNotification = (r: Route) => {
      const shown = model.top(cur.current);
      // Start over at the target (a tab, or a page over the chats root), whatever is open now.
      reset(r);
      // The same room stays mounted, even when the pages under it go. Under a picture only the picture closes.
      if (shown.name === 'room' && r.name === 'room' && shown.roomId === r.roomId) reopened.forEach((handler) => handler(r));
    };
    const onPop = (e: PopStateEvent) => {
      clearTimeout(pending);
      pending = undefined;
      if (resetting) {
        resetting = false;
        // Whatever is current now: a child may already have navigated from the reset state.
        rewrite(cur.current);
        return;
      }
      const layer = layers.at(-1);
      if (layer) {
        const current = cur.current;
        history.pushState(entry(model.historyIndex(current)), '', toPath(model.top(current)));
        layer.close();
        return;
      }
      // The browser already animated an edge swipe; a view transition on top would play twice.
      commit(model.afterPop(cur.current, entryIndex(e.state), location.pathname), !e.hasUAVisualTransition);
    };
    return { push, pushFromPage, replace, switchTab, back, reset, onPop, interceptBack, onRoomReopened, openFromNotification };
  }, []);

  // A layout effect: it runs before any child's useEffect, so a child that navigates as it mounts
  // (a deep link, the /add/ prompt) does so on seeded history instead of being overwritten by it.
  const seeded = useRef(false);
  useLayoutEffect(() => {
    // Seed once. StrictMode re-runs this effect (the ref survives that, and by then a child may
    // already have navigated), and a reload keeps the entries we wrote: then the current entry is
    // already ours and shows this screen.
    if (!seeded.current) {
      seeded.current = true;
      const { seed } = boot;
      const ours = entryIndex(history.state) !== null;
      const reloaded = ours && toPath(parsePath(location.pathname)) === seed.at(-1);
      // A reload on a viewer's entry: the entry under it is the room's, already ours. Step back onto it
      // (the viewer is never a first screen) instead of writing the base again over this one.
      if (ours && parsePath(location.pathname).name === 'viewer') history.back();
      else if (!reloaded) {
        history.replaceState(entry(0), '', seed[0]);
        seed.slice(1).forEach((path, i) => history.pushState(entry(i + 1), '', path));
      }
    }
    addEventListener('popstate', api.onPop);
    return () => removeEventListener('popstate', api.onPop);
  }, [boot, api]);

  // A tap on a notification while the app is open: the worker asks this window to go there.
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const onMessage = (e: MessageEvent) => {
      const path = openMessageTarget(e.data);
      if (path !== null) api.openFromNotification(parsePath(new URL(path, location.origin).pathname));
    };
    sw.addEventListener('message', onMessage);
    return () => sw.removeEventListener('message', onMessage);
  }, [api]);

  const value = useMemo<Nav>(
    () => ({
      route: model.top(state),
      tab: state.tab,
      depth: state.stack.length,
      first: state.stack[0] ?? null,
      below: model.below(state),
      wide,
      push: api.push,
      back: api.back,
      interceptBack: api.interceptBack,
      onRoomReopened: api.onRoomReopened,
      switchTab: api.switchTab,
      replace: api.replace,
      reset: api.reset,
    }),
    [state, api, wide],
  );
  return (
    <NavContext value={value}>
      <PushFromPage value={api.pushFromPage}>{children}</PushFromPage>
    </NavContext>
  );
}

/**
 * Marks its subtree as the inside of a page open in the main area (desktop spec 6): useNav().push
 * there stacks a page over the open one instead of swapping it, as the list's push does. A room
 * still opens alone on the chats tab. In the narrow layout every push stacks anyway: nothing changes.
 */
export function NavFromPage({ children }: { children: ReactNode }) {
  const nav = useNav();
  const pushFromPage = useContext(PushFromPage)!;
  const value = useMemo<Nav>(() => ({ ...nav, push: pushFromPage }), [nav, pushFromPage]);
  return <NavContext value={value}>{children}</NavContext>;
}

export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error('useNav must be used inside <NavProvider>');
  return nav;
}
