import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { distanceFromBottom } from '../../lib/room';
import { useRoomActions } from '../../rooms';
import { toast } from '../../ui/toast';
import { atRest } from './layout';

/** This close to the top the messages before are asked for. */
const LOAD_OLDER_PX = 60;
/** In an older stretch of the room: this close to its end, the messages after it. */
const LOAD_NEWER_PX = 300;

/** Pages on their way at either end, and the ones that failed. */
type Pages = { older?: 'loading' | 'failed'; newer?: 'loading' | 'failed' };

/**
 * Loading on from both ends of what the room shows, one request at a time at each. `stretch` tells one
 * stretch of the room from another (the message the older one was opened at, undefined for the latest
 * messages): what was asked for in one that the reader has left neither holds up the next one nor says
 * anything when it fails. `holdPlace` runs just before a page joins the list. One above the reader waits until
 * the list has come back from past its top (only Safari pulls it there).
 *
 * After a failure (spec 12: a toast, the page stays as it is) a scroll does not ask again until the reader
 * retries or the connection (`connected`) has come back. Below there is no button to retry with once the toast
 * is gone, so going away from the end and coming back to it asks again too.
 *
 * Not before the room's first scroll (`placed`; a cached room catching up): the page's place could not be
 * kept, and the first scroll moves the list anyway.
 */
export function usePages(o: {
  roomId: string;
  connected: boolean;
  placed: boolean;
  stretch: string | undefined;
  hasOlder: boolean;
  holdPlace(): void;
}): {
  /** The button at the top. */
  older(): void;
  /** On every scroll of the list. */
  scrolled(list: HTMLElement): void;
} {
  const { roomId, connected, placed, stretch, hasOlder, holdPlace } = o;
  const { loadOlder, loadNewer } = useRoomActions();
  const pages = useRef<Pages>({});
  const list = useRef<HTMLElement | null>(null);
  /** The list was pulled past its top since the last page: it may still be on its way back, though it reads 0 by now. */
  const pulled = useRef(false);
  // Left, for another stretch or for another screen.
  useLayoutEffect(
    () => () => {
      pages.current = {};
    },
    [stretch],
  );
  useEffect(() => {
    if (!connected) return;
    for (const end of ['older', 'newer'] as const) if (pages.current[end] === 'failed') delete pages.current[end];
  }, [connected]);

  const load = useCallback((end: keyof Pages, byHand: boolean, page: () => Promise<boolean>, failed: string, again: () => void) => {
    const here = pages.current;
    if (here[end] === 'loading' || (here[end] === 'failed' && !byHand)) return;
    here[end] = 'loading';
    const id = `load-${end}`;
    page().then(
      () => {
        delete here[end];
        // It may have been asked for again without the toast's button.
        if (pages.current === here) toast.dismiss(id);
      },
      () => {
        here[end] = 'failed';
        if (pages.current === here) toast(failed, { id, action: { label: 'ลองใหม่', onAction: again } });
      },
    );
  }, []);

  const rest = useCallback(() => {
    const el = list.current;
    // Asked too: Safari may have pulled it there and not told of it yet.
    if (!el || !(pulled.current || el.scrollTop < 0)) return undefined;
    return atRest(el).then(() => void (pulled.current = false));
  }, []);
  const older = useCallback(
    (byHand: boolean) => {
      if (placed && hasOlder) load('older', byHand, () => loadOlder(roomId, holdPlace, rest), 'โหลดข้อความเก่าไม่สำเร็จ', () => older(true));
    },
    [load, loadOlder, roomId, placed, hasOlder, holdPlace, rest],
  );
  // One page a scroll: with the latest messages not caught up yet a page can add nothing.
  const newer = useCallback(
    (byHand: boolean) => {
      if (stretch !== undefined) load('newer', byHand, () => loadNewer(roomId, holdPlace), 'โหลดข้อความถัดไปไม่สำเร็จ', () => newer(true));
    },
    [load, loadNewer, roomId, stretch, holdPlace],
  );

  function scrolled(el: HTMLElement) {
    list.current = el;
    if (el.scrollTop < 0) pulled.current = true;
    if (el.scrollTop < LOAD_OLDER_PX) older(false);
    if (distanceFromBottom(el) < LOAD_NEWER_PX) newer(false);
    else if (pages.current.newer === 'failed') delete pages.current.newer;
  }
  return { older: () => older(true), scrolled };
}
