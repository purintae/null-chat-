import { useLayoutEffect, useRef, type RefObject } from 'react';
import { viewportInsets } from '../../lib/keyboard';
import { FADE } from '../../ui/TopBar';

/**
 * The room's floating bars and the keyboard set CSS variables on the room's root, which the
 * message list's padding, the composer's `bottom` and the header's `top` read:
 * - `--bar-top` / `--bar-bottom`: the header's and the composer's heights (safe areas included).
 * - `--vv-top`: how far iOS panned the visible area down to show the field (the header follows it).
 * - `--kb`: the keyboard's height over the layout viewport's bottom (the composer sits on it).
 * - `--safe-b`: the bottom safe area, 0 while the keyboard covers the home indicator.
 * They are set straight on the element, so a keyboard or a growing composer re-renders nothing.
 */

/**
 * Keeps `name` on `root` equal to `bar`'s height (px) and reports how much it changed, and where `list` was
 * scrolled just before: the browser itself moves a list that stood further down than its new end.
 */
export function useBarHeight(
  root: RefObject<HTMLElement | null>,
  bar: RefObject<HTMLElement | null>,
  list: RefObject<HTMLElement | null>,
  name: string,
  onChange: (delta: number, top: number) => void,
) {
  const latest = useRef(onChange);
  useLayoutEffect(() => {
    latest.current = onChange;
  });
  useLayoutEffect(() => {
    const r = root.current;
    const el = bar.current;
    if (!r || !el) return;
    let prev: number | null = null;
    const apply = () => {
      const h = el.offsetHeight;
      if (h === prev) return;
      const delta = prev === null ? 0 : h - prev;
      prev = h;
      const top = list.current?.scrollTop ?? 0;
      r.style.setProperty(name, `${h}px`);
      latest.current(delta, top);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [root, bar, list, name]);
}

/** Calls `onResize` whenever `target` changes size (a window resize, a rotation). */
export function useResize(target: RefObject<HTMLElement | null>, onResize: () => void) {
  const latest = useRef(onResize);
  useLayoutEffect(() => {
    latest.current = onResize;
  });
  useLayoutEffect(() => {
    const el = target.current;
    if (!el) return;
    const ro = new ResizeObserver(() => latest.current());
    ro.observe(el);
    return () => ro.disconnect();
  }, [target]);
}

/**
 * Follows the visual viewport (spec 7.2): the composer stays on the keyboard and the header at the
 * visible top. iOS may also scroll the document itself to show the focused field; the page never
 * scrolls (spec 14), so that is undone and the composer moves instead.
 *
 * However the field took focus (a tap on it, or the composer focused from the message menu's
 * reply or edit), the insets are read again until the keyboard has settled: right after a focus
 * change, on the frames after undoing a document scroll (iOS reports the visual viewport's new
 * place a frame late), and through the keyboard's animation. A reading taken mid-way that is never
 * followed by another viewport event once left the composer under the keyboard.
 */
export function useKeyboardInsets(root: RefObject<HTMLElement | null>, onChange: () => void) {
  const latest = useRef(onChange);
  useLayoutEffect(() => {
    latest.current = onChange;
  });
  useLayoutEffect(() => {
    const r = root.current;
    if (!r) return;
    const vv = window.visualViewport ?? null;
    let last = '';
    let frame = 0;
    let timers: ReturnType<typeof setTimeout>[] = [];
    const measure = () => {
      const v = viewportInsets(window.innerHeight, vv);
      const key = `${v.top}|${v.bottom}|${v.keyboard}`;
      if (key === last) return;
      last = key;
      r.style.setProperty('--vv-top', `${v.top}px`);
      r.style.setProperty('--kb', `${v.bottom}px`);
      r.style.setProperty('--safe-b', v.keyboard ? '0px' : 'env(safe-area-inset-bottom)');
      latest.current();
    };
    /** Reads again on the next two frames (after a scroll is undone, or a viewport change lands). */
    const settle = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(apply);
      });
    };
    function apply() {
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0);
        settle();
      }
      measure();
    }
    /** A focus change may raise or drop the keyboard: follow it through its animation. */
    const follow = () => {
      timers.forEach(clearTimeout);
      timers = KEYBOARD_SETTLE_MS.map((ms) => setTimeout(apply, ms));
      settle();
    };
    apply();
    vv?.addEventListener('resize', apply);
    vv?.addEventListener('scroll', apply);
    window.addEventListener('resize', apply);
    window.addEventListener('scroll', apply);
    document.addEventListener('focusin', follow);
    document.addEventListener('focusout', follow);
    return () => {
      cancelAnimationFrame(frame);
      timers.forEach(clearTimeout);
      vv?.removeEventListener('resize', apply);
      vv?.removeEventListener('scroll', apply);
      window.removeEventListener('resize', apply);
      window.removeEventListener('scroll', apply);
      document.removeEventListener('focusin', follow);
      document.removeEventListener('focusout', follow);
    };
  }, [root]);
}

/** When to read the viewport again after a focus change: iOS's keyboard takes about a third of a second to come up. */
const KEYBOARD_SETTLE_MS = [100, 250, 400, 650];

/** A row of the list and where it stood: from the top of the screen, and from the top of the list's content. */
export interface HeldRow {
  id: string;
  top: number;
  offset: number;
}

const topIn = (list: HTMLElement, row: Element) => row.getBoundingClientRect().top - list.getBoundingClientRect().top;

/**
 * The first message on screen, just before the rows change: `putBack` has it stand there again after. One
 * whose top shows, if there is one: it stays put even when the message it is cut off by grows.
 */
export function heldRow(list: HTMLElement): HeldRow | null {
  const edge = parseFloat(getComputedStyle(list).paddingTop) || 0;
  let row: Element | null = null;
  for (const next of list.querySelectorAll('[id^="msg-"]')) {
    const top = topIn(list, next);
    if (row && top >= list.clientHeight) break;
    row = next;
    if (top >= edge) break;
  }
  return row && { id: row.id, top: topIn(list, row), offset: topIn(list, row) + list.scrollTop };
}

/**
 * Puts a held row back where it stood, and gives how much came in above it. Measured, never added blindly: the
 * browser may have moved the list by itself already (scroll anchoring: Chrome, and Safari on iOS 27, but not at
 * the very top). Then, and when nothing came in above it, the list is left alone: the reader may be scrolling it
 * at this moment.
 */
export function putBack(list: HTMLElement, held: HeldRow): number {
  const row = document.getElementById(held.id);
  if (!row) return 0;
  // Read first: that is when the browser's own move shows.
  const { scrollTop } = list;
  const top = topIn(list, row);
  const added = top + scrollTop - held.offset;
  if (Math.abs(added) < 1) return 0;
  if (Math.abs(top - held.top) >= 1) list.scrollTop = scrollTop + top - held.top;
  return added;
}

/** A list that is in one place for so many frames stands still. */
const STILL_FRAMES = 3;
/** How long a page may wait for that: a finger can hold the list down, or flick it again and again. */
const REST_MS = 1_500;

/**
 * Resolves once a list that was pulled past its top is back and stands still. While Safari springs it back it takes
 * no other place for it: the list goes on to the top of whatever has come in above, asks for the next page there,
 * and so on; given two places within one spring, it flies thousands of px past the top and is blank until it is back.
 */
export function atRest(list: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    let top = NaN;
    let still = 0;
    let frame = 0;
    const done = () => {
      cancelAnimationFrame(frame);
      clearTimeout(limit);
      resolve();
    };
    const limit = setTimeout(done, REST_MS);
    const look = () => {
      const now = list.scrollTop;
      still = now >= 0 && now === top ? still + 1 : 0;
      top = now;
      if (still >= STILL_FRAMES) done();
      else frame = requestAnimationFrame(look);
    };
    look();
  });
}

/**
 * Scrolls the list (never the page: no scrollIntoView, which also scrolls every scrollable
 * ancestor) so `target` sits at the top of what shows between the bars, or in its middle; `nearest`: only as
 * far as it takes to show, clear of the header's fade.
 */
export function scrollInList(list: HTMLElement, target: HTMLElement, align: 'start' | 'center' | 'nearest') {
  const style = getComputedStyle(list);
  const padTop = parseFloat(style.paddingTop) || 0;
  const padBottom = parseFloat(style.paddingBottom) || 0;
  // Read first, as in `putBack`.
  const { scrollTop } = list;
  const box = target.getBoundingClientRect();
  const offset = box.top - list.getBoundingClientRect().top;
  const last = list.clientHeight - padBottom - box.height;
  const want = { start: padTop, center: Math.max(padTop, (padTop + last) / 2), nearest: Math.max(padTop + FADE, Math.min(offset, last)) }[align];
  if (offset !== want) list.scrollTop = scrollTop + offset - want;
}
