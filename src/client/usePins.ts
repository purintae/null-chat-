import { useCallback, useEffect, useRef } from 'react';
import type { RoomPins } from '@/shared/protocol';
import { api, ApiError } from './api';
import { reconcilePins, type RoomState } from './store';
import { toast } from './ui/toast';

/** `full`: the room has its three pins already; the room's state now holds the ones the server has. */
export type PinOutcome = 'done' | 'full' | 'failed' | 'unknown';

const pinsIn = (error: unknown): RoomPins | null =>
  error instanceof ApiError && error.status === 409 ? ((error.data as { pins?: RoomPins } | undefined)?.pins ?? null) : null;

/**
 * A room's pins: loading them, and changing them for everyone in the room. The bar changes when the server
 * says so, not before: three places are shared by two people. A write is sent once; when no answer comes,
 * what the server really has decides. Every failure is told here, in one toast.
 */
export function usePins(o: {
  current(roomId: string): RoomState | undefined;
  online: boolean;
  update(roomId: string, fn: (s: RoomState) => RoomState): RoomState;
  refreshRooms(): Promise<void>;
}) {
  const latest = useRef(o);
  latest.current = o;
  /** Rooms whose pins are being asked for; true when they changed meanwhile, so the answer may lack one. */
  const loading = useRef(new Map<string, boolean>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  /** False once signed out, or when the room left this device while the answer was on its way. */
  const take = useCallback((roomId: string, pins: RoomPins): void => {
    const { current, update } = latest.current;
    if (alive.current && current(roomId)) update(roomId, (s) => reconcilePins(s, pins));
  }, []);

  const loadPins = useCallback(
    async (roomId: string): Promise<void> => {
      if (loading.current.has(roomId)) {
        loading.current.set(roomId, true);
        return;
      }
      try {
        do {
          loading.current.set(roomId, false);
          take(roomId, await api.pins(roomId));
        } while (loading.current.get(roomId));
      } catch {
        // The room works without them, and asks again when it reconnects or is opened again.
      } finally {
        loading.current.delete(roomId);
      }
    },
    [take],
  );

  const change = useCallback(
    async (roomId: string, id: string, wanted: boolean, write: () => Promise<RoomPins>): Promise<PinOutcome> => {
      const fail = (): PinOutcome => {
        if (alive.current) toast(wanted ? 'ปักหมุดไม่สำเร็จ' : 'เอาหมุดออกไม่สำเร็จ');
        return 'failed';
      };
      if (!latest.current.online) return fail();
      try {
        take(roomId, await write());
        return 'done';
      } catch (error) {
        const full = pinsIn(error);
        if (full) {
          take(roomId, full);
          return 'full';
        }
        if (error instanceof ApiError && error.status < 500 && error.status !== 408) {
          // The room closed (unfriended, blocked, a deleted account): the list says so.
          if (error.status === 403 && alive.current) void latest.current.refreshRooms();
          return fail();
        }
        try {
          const actual = await api.pins(roomId);
          take(roomId, actual);
          return actual.pins.some((p) => p.messageId === id) === wanted ? 'done' : fail();
        } catch {
          // On reconnect the ordinary catch-up brings the pins as they are.
          if (alive.current) toast('ตรวจสอบหมุดไม่ได้ รอเชื่อมต่ออีกครั้ง');
          return 'unknown';
        }
      }
    },
    [take],
  );

  const pin = useCallback(
    (roomId: string, id: string, replace?: string) => change(roomId, id, true, () => api.pin(roomId, id, replace)),
    [change],
  );
  const unpin = useCallback((roomId: string, id: string) => change(roomId, id, false, () => api.unpin(roomId, id)), [change]);
  return { loadPins, pin, unpin };
}
