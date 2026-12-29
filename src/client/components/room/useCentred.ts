import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import { distanceFromBottom, showScrollDown } from '../../lib/room';
import { FADE } from '../../ui/TopBar';
import { scrollInList } from './layout';

type Box = RefObject<HTMLElement | null>;

/**
 * The message that was just gone to, in the middle of what shows between the room's bars, and kept there while the
 * room settles around it: the search's keyboard goes with its list, its arrows can take a row of their own, a card
 * lands. Only until `release`, or until the reader scrolls (`scrolled`, on each scroll of the list).
 * `down`: the scroll-down button over the list, while there is one; in an older stretch (`old`) there always is.
 */
export function useCentred({ list, topBar, bottomBar, down, old }: { list: Box; topBar: Box; bottomBar: Box; down: Box; old: boolean }): {
  centre(id: string): void;
  /** The message that is kept there, until the reader scrolls. */
  held(): string | null;
  /** After a change of size: puts the message back in the middle. False when there is none to keep there. */
  keep(): boolean;
  scrolled(): void;
  release(): void;
} {
  /** The message, and where the list stood with it in the middle. */
  const landed = useRef<{ id: string; top: number } | null>(null);

  // A trip that began in another stretch centres its message in this one.
  const inOld = useRef(old);
  useLayoutEffect(() => {
    inOld.current = old;
  });
  /** How far over the composer the button reached when it was last there. */
  const reach = useRef(0);

  /**
   * Whether nothing lies over it: the bars, the fades beyond them, the button. The button counts when it shows with
   * the list where it stands now, there already or not: else a word moved clear of it, which can take the list so
   * near its end that the button goes, would be put back under it the next time.
   */
  const clear = useCallback(
    (el: HTMLElement, mark: Element) => {
      const { top, bottom } = mark.getBoundingClientRect();
      const from = (topBar.current?.getBoundingClientRect().bottom ?? 0) + FADE;
      const to = bottomBar.current?.getBoundingClientRect().top ?? window.innerHeight;
      if (down.current) reach.current = to - down.current.getBoundingClientRect().top;
      return top >= from && bottom <= to - Math.max(FADE, inOld.current || showScrollDown(el) ? reach.current : 0);
    },
    [topBar, bottomBar, down],
  );
  const centre = useCallback(
    (id: string) => {
      const el = list.current;
      const row = document.getElementById(`msg-${id}`);
      if (!el || !row) return;
      scrollInList(el, row, 'center');
      // Of one as tall as the screen or taller it is the word it was found by that has to be seen.
      const mark = row.querySelector('mark');
      if (mark && !clear(el, mark)) scrollInList(el, mark, 'center');
      landed.current = { id, top: el.scrollTop };
    },
    [list, clear],
  );
  const release = useCallback(() => void (landed.current = null), []);
  /**
   * Whether nobody has scrolled since. When the list gets shorter (the keyboard goes) the browser itself moves one
   * that stood further down than there is now, to its new end.
   */
  const untouched = useCallback(() => {
    const at = landed.current;
    const el = list.current;
    return !!at && !!el && (el.scrollTop === at.top || (el.scrollTop < at.top && distanceFromBottom(el) <= 1));
  }, [list]);
  const held = useCallback(() => (untouched() ? landed.current!.id : null), [untouched]);
  const keep = useCallback(() => {
    const id = held();
    if (id !== null) centre(id);
    return id !== null;
  }, [held, centre]);
  const scrolled = useCallback(() => {
    if (!untouched()) release();
  }, [untouched, release]);
  return { centre, held, keep, scrolled, release };
}
