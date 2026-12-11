import { useLayoutEffect, useRef, type RefObject } from 'react';
import { viewportInsets } from '../../lib/keyboard';

/**
 * The room's floating bars and the keyboard set CSS variables on the room's root, which the
 * message list's padding, the composer's `bottom` and the header's `top` read:
 * - `--bar-top` / `--bar-bottom`: the header's and the composer's heights (safe areas included).
 * - `--vv-top`: how far iOS panned the visible area down to show the field (the header follows it).
 * - `--kb`: the keyboard's height over the layout viewport's bottom (the composer sits on it).
 * - `--safe-b`: the bottom safe area, 0 while the keyboard covers the home indicator.
 * They are set straight on the element, so a keyboard or a growing composer re-renders nothing.
 */

/** Keeps `name` on `root` equal to `bar`'s height (px) and reports how much it changed. */
export function useBarHeight(root: RefObject<HTMLElement | null>, bar: RefObject<HTMLElement | null>, name: string, onChange: (delta: number) => void) {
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
      r.style.setProperty(name, `${h}px`);
      latest.current(delta);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [root, bar, name]);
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
    const apply = () => {
      if (window.scrollY !== 0) window.scrollTo(0, 0);
      const v = viewportInsets(window.innerHeight, vv);
      const key = `${v.top}|${v.bottom}|${v.keyboard}`;
      if (key === last) return;
      last = key;
      r.style.setProperty('--vv-top', `${v.top}px`);
      r.style.setProperty('--kb', `${v.bottom}px`);
      r.style.setProperty('--safe-b', v.keyboard ? '0px' : 'env(safe-area-inset-bottom)');
      latest.current();
    };
    apply();
    vv?.addEventListener('resize', apply);
    vv?.addEventListener('scroll', apply);
    window.addEventListener('resize', apply);
    window.addEventListener('scroll', apply);
    return () => {
      vv?.removeEventListener('resize', apply);
      vv?.removeEventListener('scroll', apply);
      window.removeEventListener('resize', apply);
      window.removeEventListener('scroll', apply);
    };
  }, [root]);
}

/**
 * Scrolls the list (never the page: no scrollIntoView, which also scrolls every scrollable
 * ancestor) so `target` sits at the top of what shows between the bars, or in its middle.
 */
export function scrollInList(list: HTMLElement, target: HTMLElement, align: 'start' | 'center') {
  const style = getComputedStyle(list);
  const padTop = parseFloat(style.paddingTop) || 0;
  const padBottom = parseFloat(style.paddingBottom) || 0;
  const box = target.getBoundingClientRect();
  const offset = box.top - list.getBoundingClientRect().top;
  const want = align === 'start' ? padTop : Math.max(padTop, padTop + (list.clientHeight - padTop - padBottom - box.height) / 2);
  list.scrollTop += offset - want;
}
