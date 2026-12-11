import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { parsePath, toPath, type Route, type Tab } from './routes';
import * as model from './stack';
import type { NavState } from './stack';

export interface Nav {
  /** The screen on top: the top stacked page, or the tab root when the stack is empty. */
  route: Route;
  tab: Tab;
  /** Stacked pages over the tab root (the tab bar shows only at 0). */
  depth: number;
  push(r: Route): void;
  /** Closes the top page, or goes from another tab's root to chats. Never leaves the app. */
  back(): void;
  switchTab(t: Tab): void;
  replace(r: Route): void;
}

const NavContext = createContext<Nav | null>(null);

/** history.state on entries we write: the historyIndex of the state that entry shows. */
const KEY = 'nullChatNav';
const entry = (idx: number) => ({ [KEY]: idx });
function entryIndex(state: unknown): number | null {
  const idx = typeof state === 'object' && state !== null ? (state as Record<string, unknown>)[KEY] : undefined;
  return typeof idx === 'number' ? idx : null;
}

/** Fallback that unblocks back() if a traversal's popstate never arrives (it always should). */
const TRAVERSAL_TIMEOUT_MS = 1000;

/** Applies a state change inside a view transition when the browser has one and motion is allowed. */
function animate(update: () => void) {
  if (typeof document.startViewTransition !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) update();
  else document.startViewTransition(() => flushSync(update));
}

/**
 * Tab + stack navigator on the History API (spec 5.3). Its own NavState is the source of truth
 * and is mirrored into history. back() only calls history.back(): system back, the in-page back
 * button and the iOS edge swipe all arrive as popstate and share one path.
 * back() and the switch to chats are ignored while a traversal is pending, and back() does
 * nothing on the chats root, so a double tap can never leave the app.
 * `initial` is read once, at mount.
 */
export function NavProvider({ initial, children }: { initial: Route; children: ReactNode }) {
  const [boot] = useState(() => model.fromRoute(initial));
  const [state, setState] = useState(boot.state);
  const cur = useRef(state);

  const api = useMemo(() => {
    const commit = (next: NavState, withTransition = true) => {
      if (next === cur.current) return;
      cur.current = next;
      if (withTransition) animate(() => setState(next));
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
    const switchTab = (t: Tab) => {
      const s = cur.current;
      const next = model.switchTab(s, t);
      if (next === s) return;
      const op = model.historyOp(s.tab, t);
      // Back to chats: the popstate handler commits back(s) when the base entry is shown.
      if (op === 'back') traverseBack();
      else go(next, op);
    };
    const push = (r: Route) => (r.name === 'tab' ? switchTab(r.tab) : go(model.push(cur.current, r), 'push'));
    const replace = (r: Route) =>
      r.name === 'tab' || !cur.current.stack.length ? push(r) : go(model.replace(cur.current, r), 'replace');
    const onPop = (e: PopStateEvent) => {
      clearTimeout(pending);
      pending = undefined;
      // The browser already animated an edge swipe; a view transition on top would play twice.
      commit(model.afterPop(cur.current, entryIndex(e.state), location.pathname), !e.hasUAVisualTransition);
    };
    return { push, replace, switchTab, back, onPop };
  }, []);

  useEffect(() => {
    // Seed once. StrictMode re-runs this effect, and a reload keeps the entries we wrote: in
    // both cases the current entry is already ours and shows this screen.
    const { seed } = boot;
    const seeded = entryIndex(history.state) !== null && toPath(parsePath(location.pathname)) === seed.at(-1);
    if (!seeded) {
      history.replaceState(entry(0), '', seed[0]);
      seed.slice(1).forEach((path, i) => history.pushState(entry(i + 1), '', path));
    }
    addEventListener('popstate', api.onPop);
    return () => removeEventListener('popstate', api.onPop);
  }, [boot, api]);

  const value = useMemo<Nav>(
    () => ({
      route: model.top(state),
      tab: state.tab,
      depth: state.stack.length,
      push: api.push,
      back: api.back,
      switchTab: api.switchTab,
      replace: api.replace,
    }),
    [state, api],
  );
  return <NavContext value={value}>{children}</NavContext>;
}

export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error('useNav must be used inside <NavProvider>');
  return nav;
}
