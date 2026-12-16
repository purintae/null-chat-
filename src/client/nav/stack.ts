import { parsePath, TAB_PATH, toPath, type Route, type Tab } from './routes';

/**
 * Tab + stack model (spec 5.3). Pure: no DOM access; NavProvider mirrors it into history.
 *
 * History always looks like  '/'  [ '/<tab>' when tab ≠ chats ]  ...stack paths
 * so the chats tab is the base entry: back on another tab's root lands on chats, and back on
 * chats leaves the app (the browser or OS does that, not us).
 */
export interface NavState {
  tab: Tab;
  /** Pages stacked on the tab, bottom first. Never holds a tab route (the tab root is implied). */
  stack: Route[];
}

type PageName = Exclude<Route['name'], 'tab'>;

/** The tab a page opens on when it is the first screen (a deep link or a reload). */
const HOME_TAB: Record<PageName, Tab> = {
  room: 'chats',
  viewer: 'chats',
  newChat: 'chats',
  friend: 'friends',
  addFriend: 'friends',
  more: 'more',
  install: 'more',
  addLink: 'chats',
  signin: 'chats',
  signinWait: 'chats',
};

/** Initial state for a URL, plus the history paths to seed so back walks down to the chats base. */
export function fromRoute(r: Route): { state: NavState; seed: string[] } {
  // A viewer is never a first screen (a reload or a link): its room opens without it.
  if (r.name === 'viewer') return fromRoute({ name: 'room', roomId: r.roomId });
  const state: NavState =
    r.name === 'tab'
      ? { tab: r.tab, stack: [] }
      : { tab: HOME_TAB[r.name], stack: r.name === 'signinWait' ? [{ name: 'signin' }, r] : [r] };
  return { state, seed: seedOf(state) };
}

/** The history paths that show a state, the chats base first: '/', the tab's root unless chats, then each page. */
export function seedOf(s: NavState): string[] {
  return ['/', ...(s.tab === 'chats' ? [] : [TAB_PATH[s.tab]]), ...s.stack.map(toPath)];
}

/** Position of the state's top entry in our slice of history (the chats base is 0). */
export function historyIndex(s: NavState): number {
  return (s.tab === 'chats' ? 0 : 1) + s.stack.length;
}

/**
 * Opens a page on the current tab. A tab route is a tab switch, never a stacked page, and the
 * screen already on top is not stacked again (a double tap returns s).
 */
export function push(s: NavState, r: Route): NavState {
  if (r.name === 'tab') return switchTab(s, r.tab);
  if (toPath(r) === toPath(top(s))) return s;
  return { tab: s.tab, stack: [...s.stack, r] };
}

/**
 * Swaps the top page for r. On a tab root there is nothing to swap, so it opens like push.
 * A tab route swaps a lone page over the chats root for that tab's root: both sit one entry above
 * the chats base, so a deep link such as /add/:username can become /friends in place. Any other
 * tab route is a tab switch, which a stack refuses (s is returned).
 */
export function replace(s: NavState, r: Route): NavState {
  if (r.name === 'tab') {
    if (s.tab === 'chats' && s.stack.length === 1 && r.tab !== 'chats') return { tab: r.tab, stack: [] };
    return push(s, r);
  }
  if (!s.stack.length) return push(s, r);
  return { tab: s.tab, stack: [...s.stack.slice(0, -1), r] };
}

export function pop(s: NavState): NavState {
  return s.stack.length ? { tab: s.tab, stack: s.stack.slice(0, -1) } : s;
}

/** Tabs switch only from a tab root (the tab bar is hidden over a stack): otherwise s is returned. */
export function switchTab(s: NavState, tab: Tab): NavState {
  return s.stack.length || s.tab === tab ? s : { tab, stack: [] };
}

/**
 * push for the wide layouts (desktop spec 6), where the tab's list stays on screen beside the open
 * page. A room always opens on the chats tab (its row there is the one highlighted), and the viewer
 * stacks over its room as on the phone. Any other page depends on where it was opened `from`: from
 * the list ('list') it opens on the current tab as its only page, swapping the open page instead of
 * stacking another; from inside an open page ('page') it stacks over that page, as on the phone, so
 * it gets a back button (More › การแจ้งเตือน › ดูวิธีติดตั้ง). The screen already on top returns s.
 */
export function openWide(s: NavState, r: Route, from: 'list' | 'page' = 'list'): NavState {
  if (r.name === 'tab') return switchTabWide(s, r.tab);
  if (r.name === 'viewer' || (from === 'page' && r.name !== 'room' && s.stack.length)) return push(s, r);
  const next: NavState = { tab: r.name === 'room' ? 'chats' : s.tab, stack: [r] };
  return sameScreens(s, next) ? s : next;
}

/** switchTab for the wide layouts: the rail is always on screen, so a tab tap also closes any open page. */
export function switchTabWide(s: NavState, tab: Tab): NavState {
  const next: NavState = { tab, stack: [] };
  return sameScreens(s, next) ? s : next;
}

/** Whether two states show the same screens (the same history paths). */
export function sameScreens(a: NavState, b: NavState): boolean {
  return seedOf(a).join('\n') === seedOf(b).join('\n');
}

/**
 * How a change in the wide layouts moves history: 'replace' on the same tab at the same history
 * index (a room swapped for another), 'push' for one more entry on the same tab (the viewer, a page
 * over the chats base, a page opened from an open page), and 'rewrite' for anything else, every tab
 * change included: history is then rewritten as seedOf(to), as reset does. A tab change rewrites
 * even at the same index, because the rewrite's pushState drops forward entries (a closed viewer's,
 * say) that an in-place replaceState would leave for the browser's forward to land on.
 */
export function wideHistoryOp(from: NavState, to: NavState): 'replace' | 'push' | 'rewrite' {
  if (from.tab !== to.tab) return 'rewrite';
  const step = historyIndex(to) - historyIndex(from);
  return step === 0 ? 'replace' : step === 1 ? 'push' : 'rewrite';
}

/** Closes the top page; on another tab's root goes to chats; on the chats root the app exits. */
export function back(s: NavState): { state: NavState; exit: boolean } {
  if (s.stack.length) return { state: pop(s), exit: false };
  if (s.tab !== 'chats') return { state: { tab: 'chats', stack: [] }, exit: false };
  return { state: s, exit: true };
}

/**
 * How a change should animate (spec 5.3): a page slides in on 'push' (a deeper stack, or a page
 * swapped for another) and out on 'back'. A tab switch, a change between tab roots, or the viewer opening or closing cuts (null).
 */
export type NavDir = 'push' | 'back';
export function navDirection(from: NavState, to: NavState): NavDir | null {
  // The viewer cuts in and out: it is an overlay on a room that stays where it is, not a page.
  if (top(from).name === 'addFriend' || top(to).name === 'addFriend') return null;
  if (top(from).name === 'viewer' || top(to).name === 'viewer') return null;
  if (from.tab !== to.tab || (!from.stack.length && !to.stack.length)) return null;
  return to.stack.length < from.stack.length ? 'back' : 'push';
}

/**
 * navDirection for the wide layouts (desktop spec 6): the list stays on screen beside the main area,
 * so a page opened from it, swapped for another or closed back to the empty main area cuts. Only a
 * page stacked over the open one (opened from inside it) slides in, and out again on back.
 */
export function navDirectionWide(from: NavState, to: NavState): NavDir | null {
  const a = from.stack[0];
  const b = to.stack[0];
  if (!a || !b || toPath(a) !== toPath(b) || (from.stack.length < 2 && to.stack.length < 2)) return null;
  return navDirection(from, to);
}

export function top(s: NavState): Route {
  return s.stack.at(-1) ?? { name: 'tab', tab: s.tab };
}

/** The screen back would show: the page under the top one, or the tab root; null on a tab root. */
export function below(s: NavState): Route | null {
  if (!s.stack.length) return null;
  return s.stack.at(-2) ?? { name: 'tab', tab: s.tab };
}

/**
 * How a tab switch moves history. Chats is always the base entry: leaving it pushes, moving
 * between other tabs replaces, and returning to it goes back. A same-tab "switch" changes
 * nothing; 'replace' is returned for it (harmless), though NavProvider skips it.
 */
export function historyOp(from: Tab, to: Tab): 'push' | 'replace' | 'back' {
  if (from === to) return 'replace';
  if (from === 'chats') return 'push';
  if (to === 'chats') return 'back';
  return 'replace';
}

/**
 * State after a popstate. `idx` is the history index NavProvider stored on the entry now shown
 * (null for entries it did not write). One step back is the pop/back of the current state, as
 * long as that lands on the URL now shown; anything else (forward, a jump, a foreign entry)
 * is rebuilt from the URL.
 */
export function afterPop(cur: NavState, idx: number | null, pathname: string): NavState {
  const shown = parsePath(pathname);
  const b = back(cur);
  if (idx === historyIndex(cur) - 1 && !b.exit && toPath(top(b.state)) === toPath(shown)) return b.state;
  return fromRoute(shown).state;
}
