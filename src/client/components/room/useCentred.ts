import { useCallback, useRef, type RefObject } from 'react';
import { distanceFromBottom } from '../../lib/room';
import { scrollInList } from './layout';

/**
 * The message that was just gone to, in the middle of what shows between the room's bars, and kept there while the
 * room settles around it: the search's keyboard goes with its list, its arrows can take a row of their own, a card
 * lands. Only until `release`, or until the reader scrolls (`scrolled`, on each scroll of the list).
 */
export function useCentred(list: RefObject<HTMLElement | null>, bottomBar: RefObject<HTMLElement | null>): {
  centre(id: string): void;
  /** After a change of size: puts the message back in the middle. False when there is none to keep there. */
  keep(): boolean;
  scrolled(): void;
  release(): void;
} {
  /** The message, and where the list stood with it in the middle. */
  const landed = useRef<{ id: string; top: number } | null>(null);

  const centre = useCallback(
    (id: string) => {
      const el = list.current;
      const row = document.getElementById(`msg-${id}`);
      if (!el || !row) return;
      scrollInList(el, row, 'center');
      // One taller than the screen shows from its top: then it is the word it was found by that has to be seen.
      const mark = row.querySelector('mark');
      const bar = bottomBar.current;
      if (mark && bar && mark.getBoundingClientRect().bottom > bar.getBoundingClientRect().top) scrollInList(el, mark, 'center');
      landed.current = { id, top: el.scrollTop };
    },
    [list, bottomBar],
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
  const keep = useCallback(() => {
    if (!untouched()) return false;
    centre(landed.current!.id);
    return true;
  }, [untouched, centre]);
  const scrolled = useCallback(() => {
    if (!untouched()) release();
  }, [untouched, release]);
  return { centre, keep, scrolled, release };
}
