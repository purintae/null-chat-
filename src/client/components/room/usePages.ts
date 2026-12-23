import { useCallback, useLayoutEffect, useRef } from 'react';
import { useRoomActions } from '../../rooms';
import { toast } from '../../ui/toast';

/** Pages on their way at either end, and the ones that failed: those wait for the reader to ask again. */
type Pages = { older?: 'loading' | 'failed'; newer?: 'loading' | 'failed' };

/**
 * Loading on from both ends of what the room shows, one request at a time at each. `stretch` tells one
 * stretch of the room from another (the message the older one was opened at, undefined for the latest
 * messages): what was asked for in one that the reader has left neither holds up the next one nor says
 * anything when it fails. After a failure (spec 12: a toast, the page stays as it is) nothing is asked for
 * again until the reader retries. `holdPlace` runs just before a page joins the list.
 *
 * Not before the room's first scroll (`placed`; a cached room catching up): the page's place could not be
 * kept, and the first scroll moves the list anyway.
 */
export function usePages(o: { roomId: string; placed: boolean; stretch: string | undefined; hasOlder: boolean; holdPlace(): void }): {
  older(byHand: boolean): void;
  newer(byHand: boolean): void;
} {
  const { roomId, placed, stretch, hasOlder, holdPlace } = o;
  const { loadOlder, loadNewer } = useRoomActions();
  const pages = useRef<Pages>({});
  // Left, for another stretch or for another screen.
  useLayoutEffect(
    () => () => {
      pages.current = {};
    },
    [stretch],
  );

  const load = useCallback((end: keyof Pages, byHand: boolean, page: () => Promise<boolean>, failed: string, again: () => void) => {
    const here = pages.current;
    if (here[end] === 'loading' || (here[end] === 'failed' && !byHand)) return;
    here[end] = 'loading';
    page().then(
      () => void delete here[end],
      () => {
        here[end] = 'failed';
        if (pages.current === here) toast(failed, { action: { label: 'ลองใหม่', onAction: again } });
      },
    );
  }, []);

  const older = useCallback(
    (byHand: boolean) => {
      if (placed && hasOlder) load('older', byHand, () => loadOlder(roomId, holdPlace), 'โหลดข้อความเก่าไม่สำเร็จ', () => older(true));
    },
    [load, loadOlder, roomId, placed, hasOlder, holdPlace],
  );
  // One page a scroll: with the latest messages not caught up yet a page can add nothing.
  const newer = useCallback(
    (byHand: boolean) => {
      if (stretch !== undefined) load('newer', byHand, () => loadNewer(roomId, holdPlace), 'โหลดข้อความถัดไปไม่สำเร็จ', () => newer(true));
    },
    [load, loadNewer, roomId, stretch, holdPlace],
  );
  return { older, newer };
}
