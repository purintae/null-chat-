import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RoomActions } from '../../rooms';

/** How long going to a message may take before it is given up. */
export const JUMP_MS = 10_000;

/**
 * How going to a message ended. `missing`: the room has no such message; `failed`: nobody could say; `offline`:
 * it is not on this device, and there is no one to ask; `slow`: given up; `left`: the reader went elsewhere on
 * the way; `busy`: another trip is still going, and this one never began.
 */
export type Trip = 'found' | 'missing' | 'failed' | 'offline' | 'slow' | 'left' | 'busy';

export const TRIP_FAILED = 'ไปที่ข้อความนี้ไม่สำเร็จ ลองอีกครั้ง';

/** What the reader is told of a trip that did not get there; null when there is nothing to tell. */
export function tripText(trip: Trip): string | null {
  // Only when the server said so: any other end leaves the message where it was, to be tried again.
  if (trip === 'missing') return 'ไม่พบข้อความต้นทาง';
  return trip === 'failed' || trip === 'offline' || trip === 'slow' ? TRIP_FAILED : null;
}

/**
 * Going to a message of the room, one at a time: the pinned bar, the quotes and the activity list all go this
 * way. `goTo` is asked even for a message that is loaded, as it may have to close an older stretch first;
 * `loaded` only tells what can be done offline, and whether there is something to wait for (`going`).
 * `online` is the browser's word for it, not the socket's: the message comes over HTTP, which works while the
 * socket is on its way back.
 */
export function useJump(o: { roomId: string; online: boolean; loaded(id: string): boolean; goTo: RoomActions['goTo'] }): {
  travel(id: string, timeoutMs?: number): Promise<Trip>;
  /** Gives up the trip on its way, if there is one: it ends as `left`. Leaving the room does so too. */
  leave(): void;
  /** The message that has to be loaded first. */
  going: string | null;
} {
  const latest = useRef(o);
  useLayoutEffect(() => {
    latest.current = o;
  });
  const way = useRef<AbortController | null>(null);
  const [going, setGoing] = useState<string | null>(null);

  const leave = useCallback(() => way.current?.abort('left'), []);
  useEffect(() => leave, [o.roomId, leave]);

  const travel = useCallback(async (id: string, timeoutMs = JUMP_MS): Promise<Trip> => {
    if (way.current) return 'busy';
    const { roomId, online, loaded, goTo } = latest.current;
    const here = loaded(id);
    if (!here && !online) return 'offline';
    const stop = new AbortController();
    way.current = stop;
    if (!here) setGoing(id);
    const timer = setTimeout(() => stop.abort('slow'), timeoutMs);
    try {
      const reach = await goTo(roomId, id, { signal: stop.signal });
      // Left just as it was found: the message is there, and the reader is not.
      if (stop.signal.reason === 'left') return 'left';
      return reach === 'stopped' ? 'slow' : reach;
    } finally {
      clearTimeout(timer);
      way.current = null;
      setGoing(null);
    }
  }, []);

  return { travel, leave, going };
}
