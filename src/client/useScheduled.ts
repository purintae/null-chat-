import { useCallback, useEffect, useRef, useState } from 'react';
import { MESSAGE_MAX } from '@/shared/limits';
import type { ScheduledMessage } from '@/shared/protocol';
import { v7 as uuidv7 } from 'uuid';
import { api, ApiError } from './api';
import { isUnsent, type RoomState } from './store';

/**
 * `full`: the room has its 20 already; `sent`: the message has gone out, so there is nothing to change;
 * `gone`: it was cancelled elsewhere; `unavailable`: it still waits as it was; `unknown`: nobody could say.
 */
export type ScheduleOutcome = 'done' | 'failed' | 'full' | 'sent' | 'gone' | 'unavailable' | 'unknown';

type Change = { text?: string; sendAt?: number };
type Items = readonly ScheduledMessage[];
/**
 * The latest try under a held id. `mixed`: the tries had different words, and either may be the one that waits.
 * `seen`: a list has shown it waiting, so its sender knows that it is scheduled.
 */
interface Held {
  id: string;
  text: string;
  sendAt: number;
  mixed: boolean;
  seen: boolean;
}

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
  connected: boolean;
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
   * send of the same words with it keeps the room from taking the scheduled copy too.
   */
  const held = useRef(new Map<string, Held>());
  /** By room, schedules that a normal send replaced and whose cancel has had no definite answer. */
  const unwanted = useRef(new Map<string, Set<string>>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const take = useCallback((roomId: string, items: Items): void => {
    if (!alive.current) return;
    const h = held.current.get(roomId);
    const row = h && items.find((m) => m.id === h.id);
    if (h && row) {
      // Seen, and now with other words: edited on purpose, here or elsewhere. It is not ours to take back any more.
      if (h.seen && row.text !== h.text) held.current.delete(roomId);
      else if (row.text === h.text && row.sendAt === h.sendAt) held.current.set(roomId, { ...h, mixed: false, seen: true });
    }
    taken.current.set(roomId, (taken.current.get(roomId) ?? 0) + 1);
    setLists((all) => (sameList(all[roomId] ?? NONE, items) ? all : { ...all, [roomId]: items }));
  }, []);

  /** Takes back a schedule nobody wants; how it went is told to no one, and a row left over shows in the list. */
  const takeBack = useCallback(
    async (roomId: string, id: string): Promise<void> => {
      try {
        take(roomId, (await api.cancelScheduled(roomId, id)).items);
      } catch (error) {
        if (!refusal(error)) return; // no answer: the next list that has the row cancels again
      }
      unwanted.current.get(roomId)?.delete(id);
    },
    [take],
  );

  /**
   * Asks for a room's list, takes it, and cancels again what it still has of the schedules to take back. A list
   * that is `stale` by the time it comes is left alone.
   */
  const fetchList = useCallback(
    async (roomId: string, stale?: () => boolean): Promise<Items> => {
      // Only those from before the request: an older list says nothing about one given up since.
      const givenUp = [...(unwanted.current.get(roomId) ?? [])];
      const { items } = await api.scheduled(roomId);
      if (stale?.()) return items;
      take(roomId, items);
      if (!alive.current) return items;
      for (const id of givenUp) {
        // Its sender may have acted on the row while the list was on its way.
        if (!unwanted.current.get(roomId)?.has(id)) continue;
        if (items.some((m) => m.id === id)) void takeBack(roomId, id);
        else unwanted.current.get(roomId)?.delete(id);
      }
      return items;
    },
    [take, takeBack],
  );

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
          await fetchList(roomId, () => taken.current.get(roomId) !== before);
        } while (alive.current && loading.current.get(roomId));
      } catch {
        // What was loaded before stays; asked again on reconnecting and on opening the room.
      } finally {
        loading.current.delete(roomId);
      }
    },
    [fetchList],
  );

  // A cancel lost with the connection is tried again when it is back, whichever room is on screen then.
  const { connected } = o;
  useEffect(() => {
    if (!connected) return;
    for (const [roomId, ids] of unwanted.current) if (ids.size > 0) void loadScheduled(roomId);
  }, [connected, loadScheduled]);

  const scheduledChanged = useCallback(
    (roomId: string) => void (asked.current.has(roomId) && loadScheduled(roomId)),
    [loadScheduled],
  );

  /** A request of its own, not one already on its way: its answer must be newer than the command. Null: no answer. */
  const read = useCallback(
    async (roomId: string): Promise<Items | null> => {
      try {
        return await fetchList(roomId);
      } catch {
        return null;
      }
    },
    [fetchList],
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

  /** Whether the room has this message: its fate is known. A send of mine that is still pending does not count. */
  const settled = useCallback((roomId: string, id: string) => latest.current.current(roomId)?.messages.get(id)?.status === 'sent', []);

  /**
   * The held entry whose id these words may go under again: the room takes an id once, so there is no second copy.
   * With other words not once the room has the message, and never with one unsent since: they would not show.
   */
  const reusable = useCallback(
    (roomId: string, text: string): Held | undefined => {
      const h = held.current.get(roomId);
      const room = latest.current.current(roomId);
      if (!h || (room && isUnsent(room, h.id))) return undefined;
      return (h.text === text && !h.mixed) || !settled(roomId, h.id) ? h : undefined;
    },
    [settled],
  );

  /** The id a normal send of these words (no files) must use, so that only one of the two arrives. */
  const heldId = useCallback(
    (roomId: string, text: string): string | undefined => {
      const h = reusable(roomId, text);
      return h && h.text === text && !h.mixed ? h.id : undefined;
    },
    [reusable],
  );

  const letGo = useCallback((roomId: string, id: string) => {
    if (held.current.get(roomId)?.id === id) held.current.delete(roomId);
  }, []);

  /**
   * A normal send has gone out in this room, under `sentId` (none for files). The schedule is taken back, unless
   * its sender has seen it waiting and this is not that message.
   */
  const takeBackHeld = useCallback(
    (roomId: string, sentId?: string) => {
      const h = held.current.get(roomId);
      if (!h) return;
      held.current.delete(roomId);
      if (settled(roomId, h.id) || (h.seen && h.id !== sentId)) return;
      const ids = unwanted.current.get(roomId) ?? new Set<string>();
      unwanted.current.set(roomId, ids.add(h.id));
      void takeBack(roomId, h.id);
    },
    [settled, takeBack],
  );

  const dropHeldId = useCallback((roomId: string) => void held.current.delete(roomId), []);

  // ---- commands ---------------------------------------------------------------

  const schedule = useCallback(
    async (roomId: string, text: string, sendAt: number, replyToId?: string): Promise<ScheduleOutcome> => {
      const t = text.trim();
      if (!t || t.length > MESSAGE_MAX) return 'failed';
      // One its sender has seen waiting is replaced by the same words only: other words are another message.
      const found = reusable(roomId, t);
      const again = found && (!found.seen || found.text === t) ? found : undefined;
      const id = again?.id ?? uuidv7();
      const same = again?.text === t;
      held.current.set(roomId, { id, text: t, sendAt, mixed: !!again && (again.mixed || !same), seen: same && again.seen });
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
    [letGo, noteRefusal, read, reusable, take],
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

  /** A row its sender acts on is theirs again: it is not taken back any more. Before the request goes out. */
  const keep = useCallback((roomId: string, id: string) => void unwanted.current.get(roomId)?.delete(id), []);

  const reschedule = useCallback(
    (roomId: string, id: string, change: Change): Promise<ScheduleOutcome> => {
      const wanted: Change = { ...change, ...(change.text === undefined ? {} : { text: change.text.trim() }) };
      keep(roomId, id);
      return command(roomId, id, 'sent', () => api.reschedule(roomId, id, wanted), async (row) => {
        if (!row) return fate(roomId, id, 'sent', 'gone');
        const same = (wanted.text === undefined || row.text === wanted.text) && (wanted.sendAt === undefined || row.sendAt === wanted.sendAt);
        return same ? 'done' : 'unavailable';
      });
    },
    [command, fate, keep],
  );

  const cancelScheduled = useCallback(
    (roomId: string, id: string) =>
      command(roomId, id, 'sent', () => api.cancelScheduled(roomId, id), async (row) =>
        row ? 'unavailable' : fate(roomId, id, 'sent', 'done'),
      ),
    [command, fate],
  );

  const sendScheduled = useCallback(
    (roomId: string, id: string) => {
      keep(roomId, id);
      return command(roomId, id, 'done', () => api.sendScheduled(roomId, id), async (row) =>
        row ? 'unavailable' : fate(roomId, id, 'done', 'gone'),
      );
    },
    [command, fate, keep],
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
    takeBackHeld,
    dropHeldId,
  };
}
