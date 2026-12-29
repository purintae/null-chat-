import { useCallback, useEffect, useRef, useState } from 'react';
import { MESSAGE_MAX } from '@/shared/limits';
import type { ScheduledMessage } from '@/shared/protocol';
import { v7 as uuidv7 } from 'uuid';
import { api, ApiError } from './api';
import type { RoomState } from './store';

/**
 * `full`: the room has its 20 already; `sent`: the message has gone out, so there is nothing to change;
 * `gone`: it was cancelled elsewhere; `unavailable`: it still waits as it was; `unknown`: nobody could say.
 */
export type ScheduleOutcome = 'done' | 'failed' | 'full' | 'sent' | 'gone' | 'unavailable' | 'unknown';

type Change = { text?: string; sendAt?: number };
type Items = readonly ScheduledMessage[];

const NONE: Items = [];
/** An answer that settles it: the server read the command and said no. */
const refusal = (error: unknown): ApiError | null => (error instanceof ApiError && error.status < 500 ? error : null);
const sameList = (a: Items, b: Items): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The messages that wait for their time, by room. Held here only, never in the room's state: that is saved on
 * the device, and what waits must not be. A command is sent once; when no answer comes, what the server really
 * has decides. Nothing is told here: each command gives its outcome to the screen that asked.
 */
export function useScheduled(o: {
  states: Record<string, RoomState>;
  current(roomId: string): RoomState | undefined;
  refreshRooms(): Promise<void>;
}) {
  const latest = useRef(o);
  latest.current = o;
  const [lists, setLists] = useState<Record<string, Items>>({});
  /** Rooms whose list has been asked for: only those follow `scheduled.changed`. */
  const asked = useRef(new Set<string>());
  /** Rooms whose list is being asked for; true when it changed meanwhile. */
  const loading = useRef(new Map<string, boolean>());
  /** How many lists each room has taken: one that was asked for before the newest is out of date. */
  const taken = useRef(new Map<string, number>());
  /**
   * The id of a text being scheduled, until it is known what became of it. Trying again replaces it, and a normal
   * send with it keeps the room from taking the scheduled copy too.
   */
  const held = useRef(new Map<string, string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const take = useCallback((roomId: string, items: Items): void => {
    if (!alive.current) return;
    taken.current.set(roomId, (taken.current.get(roomId) ?? 0) + 1);
    setLists((all) => (sameList(all[roomId] ?? NONE, items) ? all : { ...all, [roomId]: items }));
  }, []);

  const loadScheduled = useCallback(
    async (roomId: string): Promise<void> => {
      asked.current.add(roomId);
      if (loading.current.has(roomId)) {
        loading.current.set(roomId, true);
        return;
      }
      try {
        do {
          loading.current.set(roomId, false);
          const before = taken.current.get(roomId);
          const { items } = await api.scheduled(roomId);
          if (taken.current.get(roomId) === before) take(roomId, items);
        } while (alive.current && loading.current.get(roomId));
      } catch {
        // What was loaded before stays; asked again on reconnecting and on opening the room.
      } finally {
        loading.current.delete(roomId);
      }
    },
    [take],
  );

  const scheduledChanged = useCallback(
    (roomId: string) => void (asked.current.has(roomId) && loadScheduled(roomId)),
    [loadScheduled],
  );

  /** A request of its own, not one already on its way: its answer must be newer than the command. Null: no answer. */
  const read = useCallback(
    async (roomId: string): Promise<Items | null> => {
      try {
        const { items } = await api.scheduled(roomId);
        take(roomId, items);
        return items;
      } catch {
        return null;
      }
    },
    [take],
  );

  /** Whether the room has the message. Null: it could not be asked. */
  const hasText = useCallback(async (roomId: string, id: string): Promise<boolean | null> => {
    try {
      return (await api.sentTexts(roomId, [id])).some((m) => m.id === id);
    } catch {
      return null;
    }
  }, []);

  /** The room closed (unfriended, blocked, a deleted account): the list of rooms says so. */
  const noteRefusal = useCallback((error: ApiError) => {
    if (error.status === 403 && alive.current) void latest.current.refreshRooms();
  }, []);

  // ---- the held id ------------------------------------------------------------

  /** The id a normal send in this room must use now, if any. One that is in the room already is settled. */
  const heldId = useCallback((roomId: string): string | undefined => {
    const id = held.current.get(roomId);
    return id && !latest.current.current(roomId)?.messages.has(id) ? id : undefined;
  }, []);

  const letGo = useCallback((roomId: string, id: string) => {
    if (held.current.get(roomId) === id) held.current.delete(roomId);
  }, []);

  /** A normal send has used `id`: if it was the held one, the schedule is taken back, and nobody is told how that went. */
  const spendHeldId = useCallback(
    (roomId: string, id: string) => {
      if (held.current.get(roomId) !== id) return;
      held.current.delete(roomId);
      void api.cancelScheduled(roomId, id).then(
        ({ items }) => take(roomId, items),
        () => {}, // the room takes an id once, so nothing goes out twice
      );
    },
    [take],
  );

  const dropHeldId = useCallback((roomId: string) => void held.current.delete(roomId), []);

  // ---- commands ---------------------------------------------------------------

  const schedule = useCallback(
    async (roomId: string, text: string, sendAt: number, replyToId?: string): Promise<ScheduleOutcome> => {
      const t = text.trim();
      if (!t || t.length > MESSAGE_MAX) return 'failed';
      const id = heldId(roomId) ?? uuidv7();
      held.current.set(roomId, id);
      asked.current.add(roomId);
      try {
        take(roomId, (await api.schedule(roomId, id, { text: t, sendAt, ...(replyToId ? { replyToId } : {}) })).items);
        letGo(roomId, id);
        return 'done';
      } catch (error) {
        const no = refusal(error);
        if (no) {
          letGo(roomId, id);
          noteRefusal(no);
          return no.error === 'full' || no.error === 'sent' ? no.error : 'failed';
        }
        if (!alive.current) return 'unknown';
        const items = await read(roomId);
        if (!items) return 'unknown';
        // Not there is not the end of it: the request may still arrive, so the id is kept.
        if (!items.some((m) => m.id === id && m.text === t && m.sendAt === sendAt)) return 'failed';
        letGo(roomId, id);
        return 'done';
      }
    },
    [heldId, letGo, noteRefusal, read, take],
  );

  /** For a row that is gone: what became of the message, by whether the room has it. */
  const fate = useCallback(
    async (roomId: string, id: string, inRoom: ScheduleOutcome, notInRoom: ScheduleOutcome): Promise<ScheduleOutcome> => {
      const has = await hasText(roomId, id);
      return has === null ? 'unknown' : has ? inRoom : notInRoom;
    },
    [hasText],
  );

  /**
   * One command on a message that waits. `unanswered` reads the outcome from the row as the server has it now
   * (undefined: it is gone). `sent`: what the command is called when the message turns out to be in the room.
   */
  const command = useCallback(
    async (
      roomId: string,
      id: string,
      sent: ScheduleOutcome,
      write: () => Promise<{ items: ScheduledMessage[] }>,
      unanswered: (row: ScheduledMessage | undefined) => Promise<ScheduleOutcome>,
    ): Promise<ScheduleOutcome> => {
      try {
        take(roomId, (await write()).items);
        return 'done';
      } catch (error) {
        const no = refusal(error);
        if (no?.status === 404) {
          // Its row goes from the list here too.
          void read(roomId);
          return fate(roomId, id, sent, 'gone');
        }
        if (no) {
          noteRefusal(no);
          return 'failed';
        }
        if (!alive.current) return 'unknown';
        const items = await read(roomId);
        return items ? unanswered(items.find((m) => m.id === id)) : 'unknown';
      }
    },
    [fate, noteRefusal, read, take],
  );

  const reschedule = useCallback(
    (roomId: string, id: string, change: Change): Promise<ScheduleOutcome> => {
      const wanted: Change = { ...change, ...(change.text === undefined ? {} : { text: change.text.trim() }) };
      return command(roomId, id, 'sent', () => api.reschedule(roomId, id, wanted), async (row) => {
        if (!row) return fate(roomId, id, 'sent', 'gone');
        const same = (wanted.text === undefined || row.text === wanted.text) && (wanted.sendAt === undefined || row.sendAt === wanted.sendAt);
        return same ? 'done' : 'unavailable';
      });
    },
    [command, fate],
  );

  const cancelScheduled = useCallback(
    (roomId: string, id: string) =>
      command(roomId, id, 'sent', () => api.cancelScheduled(roomId, id), async (row) =>
        row ? 'unavailable' : fate(roomId, id, 'sent', 'done'),
      ),
    [command, fate],
  );

  const sendScheduled = useCallback(
    (roomId: string, id: string) =>
      command(roomId, id, 'done', () => api.sendScheduled(roomId, id), async (row) =>
        row ? 'unavailable' : fate(roomId, id, 'done', 'gone'),
      ),
    [command, fate],
  );

  /** What waits in a room, without those that are in the room already (the list can be a moment behind). */
  const { states } = o;
  const scheduled = useCallback(
    (roomId: string): Items => {
      const items = lists[roomId] ?? NONE;
      const messages = states[roomId]?.messages;
      // The same array while none is left out, for those that compare it.
      return messages && items.some((m) => messages.has(m.id)) ? items.filter((m) => !messages.has(m.id)) : items;
    },
    [lists, states],
  );

  return {
    scheduled,
    loadScheduled,
    scheduledChanged,
    schedule,
    reschedule,
    cancelScheduled,
    sendScheduled,
    heldId,
    spendHeldId,
    dropHeldId,
  };
}
