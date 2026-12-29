import { useCallback, useEffect, useRef, useState } from 'react';
import { MESSAGE_MAX } from '@/shared/limits';
import type { ScheduledMessage } from '@/shared/protocol';
import { v7 as uuidv7 } from 'uuid';
import { api, ApiError } from './api';
import type { DraftStore } from './local/drafts';
import { isUnsent, type RoomState } from './store';

/**
 * `full`: the room has its 20 already; `sent`: the message has gone out, so there is nothing to change;
 * `gone`: it was cancelled elsewhere; `unavailable`: it still waits as it was; `trying`: it could not be sent yet, and
 * the server goes on trying by itself; `unknown`: nobody could say.
 */
export type ScheduleOutcome = 'done' | 'failed' | 'full' | 'sent' | 'gone' | 'unavailable' | 'trying' | 'unknown';

type Change = { text?: string; sendAt?: number };
type Items = readonly ScheduledMessage[];
/** A text whose schedule may or may not have got through: its id, and how many requests for it are on their way. */
interface Held {
  id: string;
  text: string;
  busy: number;
  /** Something else was sent in its place: a request that has not left yet stays here. */
  givenUp?: true;
}
/** A held id whose schedule turned out to have worked, by a list or the room: the field may still have its words. */
export interface SettledSchedule {
  id: string;
  text: string;
}

const NONE: Items = [];
/** How long a schedule waits for the device to have its id: storage that hangs must not hold it up for good. */
const SAVE_WAIT_MS = 1_000;
/** An answer that settles it: the server read the command and said no. */
const refusal = (error: unknown): ApiError | null => (error instanceof ApiError && error.status < 500 ? error : null);
const sameList = (a: Items, b: Items): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The messages that wait for their time, by room. Held here only, never in the room's state: that is saved on
 * the device, and what waits must not be. A command is sent once; when no answer comes, what the server really
 * has decides. Nothing is told here: each command gives its outcome to the screen that asked.
 *
 * What is `held` is on the device as well, beside the room's draft: the system can end the app on the way to an
 * answer, and the words in the field would then be sent a second time.
 */
export function useScheduled(o: {
  states: Record<string, RoomState>;
  current(roomId: string): RoomState | undefined;
  refreshRooms(): Promise<void>;
  connected: boolean;
  /** The same for the whole session. */
  drafts?: DraftStore;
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
  /** By room, who waits for the next list. */
  const waiters = useRef(new Map<string, (() => void)[]>());
  /**
   * The text being scheduled in a room, only while nobody knows whether it got through. Its id stands for these
   * words alone: sent or scheduled again they keep it, so the room takes one of the two.
   */
  const held = useRef(new Map<string, Held>());
  /** `settled` as it is now. Until the screen has dealt with one it stays on the device: the field still has the words. */
  const told = useRef(new Map<string, SettledSchedule>());
  const [settled, setSettled] = useState<Record<string, SettledSchedule>>({});
  /** The lists as they are shown, for a command that ends with no answer. */
  const shown = useRef(lists);
  shown.current = lists;
  /** By room, schedules that other words or files replaced and whose cancel has had no definite answer. */
  const unwanted = useRef(new Map<string, Set<string>>());

  const { drafts } = o;
  useState(() => {
    if (!drafts) return;
    // What was held when the app ended. The rules below settle it, as if it had never been away.
    for (const [roomId, h] of Object.entries(drafts.held)) held.current.set(roomId, { ...h, busy: 0 });
    drafts.heldIn = (roomId) => {
      const h = held.current.get(roomId) ?? told.current.get(roomId);
      return h && { id: h.id, text: h.text };
    };
  });

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  /**
   * Lets go of the held id when `items` has it or the room has its message: the schedule worked, so nothing is taken
   * back and the screen is told. While a request for it is on its way, that request's own answer decides.
   */
  const settle = useCallback((roomId: string, items?: Items): void => {
    const h = held.current.get(roomId);
    if (!alive.current || !h || h.busy > 0) return;
    const room = latest.current.current(roomId);
    const inRoom = room && (room.messages.get(h.id)?.status === 'sent' || isUnsent(room, h.id));
    if (!inRoom && !items?.some((m) => m.id === h.id)) return;
    const news = { id: h.id, text: h.text };
    held.current.delete(roomId);
    told.current.set(roomId, news);
    setSettled((all) => ({ ...all, [roomId]: news }));
  }, []);

  const { states } = o;
  useEffect(() => {
    for (const roomId of held.current.keys()) settle(roomId);
  }, [states, settle]);

  const ackSettledSchedule = useCallback(
    (roomId: string): void => {
      if (!told.current.delete(roomId)) return;
      setSettled(({ [roomId]: _, ...rest }) => rest);
      drafts?.touch(roomId);
    },
    [drafts],
  );

  const take = useCallback(
    (roomId: string, items: Items): void => {
      if (!alive.current) return;
      settle(roomId, items);
      taken.current.set(roomId, (taken.current.get(roomId) ?? 0) + 1);
      setLists((all) => (sameList(all[roomId] ?? NONE, items) ? all : { ...all, [roomId]: items }));
      waiters.current.get(roomId)?.forEach((done) => done());
      waiters.current.delete(roomId);
    },
    [settle],
  );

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
        let old = false;
        do {
          loading.current.set(roomId, false);
          const before = taken.current.get(roomId);
          // Out of date, it is asked for again: the newer one can be from before the change this was about.
          await fetchList(roomId, () => (old = taken.current.get(roomId) !== before));
        } while (alive.current && (old || loading.current.get(roomId)));
      } catch {
        // What was loaded before stays; asked again on reconnecting and on opening the room.
      } finally {
        loading.current.delete(roomId);
      }
    },
    [fetchList],
  );

  /**
   * Resolves when the room's next list is in, however long that takes. By then `scheduled` has it: an empty list
   * held from before would not tell "nothing waits" from "not asked yet".
   */
  const nextScheduled = useCallback(
    (roomId: string) => new Promise<void>((done) => void waiters.current.set(roomId, [...(waiters.current.get(roomId) ?? []), done])),
    [],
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

  const dropHeldId = useCallback((roomId: string) => void (held.current.delete(roomId) && drafts?.touch(roomId)), [drafts]);

  const letGo = useCallback(
    (roomId: string, id: string) => {
      if (held.current.get(roomId)?.id === id) dropHeldId(roomId);
    },
    [dropHeldId],
  );

  /** Other words took its place, or a send used its id: the schedule is taken back. */
  const giveUp = useCallback(
    (roomId: string) => {
      const h = held.current.get(roomId);
      if (!h) return;
      h.givenUp = true;
      dropHeldId(roomId);
      const ids = unwanted.current.get(roomId) ?? new Set<string>();
      unwanted.current.set(roomId, ids.add(h.id));
      void takeBack(roomId, h.id);
    },
    [dropHeldId, takeBack],
  );

  /** The id a normal send of these words (no files) must use, so that only one of the two arrives. */
  const heldId = useCallback(
    (roomId: string, text: string): string | undefined => {
      settle(roomId);
      const h = held.current.get(roomId);
      return h?.text === text ? h.id : undefined;
    },
    [settle],
  );

  /** A normal send has gone out in this room, under the held id or another. */
  const afterSend = useCallback(
    (roomId: string) => {
      settle(roomId);
      giveUp(roomId);
      ackSettledSchedule(roomId);
    },
    [ackSettledSchedule, giveUp, settle],
  );

  // ---- commands ---------------------------------------------------------------

  const schedule = useCallback(
    async (roomId: string, text: string, sendAt: number, replyToId?: string): Promise<ScheduleOutcome> => {
      const t = text.trim();
      if (!t || t.length > MESSAGE_MAX) return 'failed';
      settle(roomId);
      if (held.current.get(roomId)?.text !== t) giveUp(roomId);
      ackSettledSchedule(roomId);
      const h = held.current.get(roomId) ?? { id: uuidv7(), text: t, busy: 0 };
      held.current.set(roomId, h);
      h.busy++;
      const { id } = h;
      asked.current.add(roomId);
      // Before the request leaves: from then on it can get through, whatever becomes of the app.
      const saved = drafts?.save(roomId);
      if (saved) {
        await Promise.race([saved, new Promise((r) => setTimeout(r, SAVE_WAIT_MS))]);
        if (!alive.current || h.givenUp) {
          h.busy--;
          return 'unknown';
        }
      }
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
        h.busy--;
        if (!items) {
          // A list that came meanwhile may have shown it.
          settle(roomId, shown.current[roomId]);
          return 'unknown';
        }
        // Not there is not the end of it: the request may still arrive, so the id is kept.
        if (!items.some((m) => m.id === id && m.text === t && m.sendAt === sendAt)) {
          settle(roomId);
          return 'failed';
        }
        letGo(roomId, id);
        return 'done';
      }
    },
    [ackSettledSchedule, drafts, giveUp, letGo, noteRefusal, read, settle, take],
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
        !row ? fate(roomId, id, 'done', 'gone') : row.state === 'sending' || row.state === 'unsure' ? 'trying' : 'unavailable',
      );
    },
    [command, fate, keep],
  );

  const settledSchedule = useCallback((roomId: string): SettledSchedule | undefined => settled[roomId], [settled]);

  /** What waits in a room, without those that are in the room already (the list can be a moment behind). */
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
    nextScheduled,
    scheduledChanged,
    schedule,
    reschedule,
    cancelScheduled,
    sendScheduled,
    heldId,
    afterSend,
    dropHeldId,
    settledSchedule,
    ackSettledSchedule,
  };
}
