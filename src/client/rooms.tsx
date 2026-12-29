import { usePins, type PinOutcome } from './usePins';
import { useReactionWrites } from './useReactionWrites';
import { useScheduled, type ScheduleOutcome } from './useScheduled';
import { PAGE, useRoomTravel } from './useRoomTravel';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MESSAGE_MAX } from '@/shared/limits';
import { SILENT, type RoomEvent, type RoomSummary, type ScheduledMessage, type ServerMsg } from '@/shared/protocol';
import type { Peer } from '@/shared/types';
import { v7 as uuidv7 } from 'uuid';
import { api } from './api';
import { toLocalAttachments } from './files/local';
import { Outbox, type OutboxStatus, type Refusal } from './files/outbox';
import type { PreparedFile } from './files/resize';
import { uploadOne } from './files/upload';
import { deletedPeer, forgetCopies, withoutFilesOf } from './lib/deletedFiles';
import { presenceByUser, sameEntries } from './lib/friends';
import { notifySettle, notifySettled, notifyShown, notifyStart, notifyToastAfter, type NotifyTrack } from './lib/notifyTrack';
import { createMaxBatcher, createThrottle, resendFrames } from './lib/rate';
import { badgeCount, totalUnread as sumUnread, withNotify } from './lib/roomPreview';
import { useLocal } from './local/context';
import { useTextRecovery, withPendingTexts } from './local/textRecovery';
import { createSnapshotSaver, saveRoomList, type SnapshotSaver } from './local/persist';
import { closeRoomNotifications, setBadge } from './push/push';
import { useSession } from './session';
import { ACK_TIMEOUT_MS } from './socket';
import { toast } from './ui/toast';
import {
  addPending,
  applyEvents,
  emptyRoom,
  loadInitial,
  markAcked,
  markFailed,
  markSending,
  releasedPreviewUrls,
  removePending,
  resetRoom,
  type RoomState,
} from './store';

const TYPING_SHOW_MS = 5000;
const TYPING_SEND_MS = 3000;
const READ_BATCH_MS = 1000;
const ROOM_RETRY_MS = 1000;
/**
 * How long a room read from the cache waits for the socket's catch-up (its first hello reply) before it
 * starts from what it has: after the start while the socket connects, and again once it is open.
 */
const CATCH_UP_WAIT_MS = 3000;

export type { ScheduleOutcome };
export type LoadStatus = 'loading' | 'ready' | 'error';
/** Where going to a message ended. `missing`: the room has no such message; `failed`: nobody could say. */
export type Reach = 'found' | 'missing' | 'failed' | 'stopped';
export interface RoomMeta {
  status: LoadStatus;
  hasMore: boolean;
  /**
   * Read from this device's cache at start and not caught up yet: the socket's first reply for the room
   * (its events since the cached cursor, leaving no gap, or a reset) has not come. Its messages show, but
   * the room places the unread line, makes its first scroll and marks read only once this is over, so what
   * arrived while the app was closed is not taken for messages that came in while the reader watched. It
   * is over on that reply, or (no reply: offline, or the server left the room out) when the socket fails
   * before opening or after CATCH_UP_WAIT_MS. Only a cached room has it.
   */
  catchingUp?: boolean;
}

/**
 * What acts on the rooms. The same functions for the whole session: a screen that only acts (or reads
 * the list when a press happens, `currentRooms`) never re-renders with the rooms.
 */
export interface RoomActions {
  react?(room: string, id: string, emoji: string, active: boolean): void;
  refreshRooms(): Promise<void>;
  /** The rooms list as it is now, for a handler to read when it runs (it re-renders nothing). */
  currentRooms(): RoomSummary[] | null;
  /** A loaded room as it is now, likewise. */
  currentRoom(roomId: string): RoomState | undefined;
  /** Asks for a room's pins; one request at a time, and silent when it fails. */
  loadPins(roomId: string): Promise<void>;
  /** Pins a message for both people (`replace` goes in the same step), or takes a pin away; failures are toasted. */
  pin(roomId: string, id: string, replace?: string): Promise<PinOutcome>;
  unpin(roomId: string, id: string): Promise<PinOutcome>;
  /** Asks for my messages that wait in a room; one request at a time, and silent when it fails. */
  loadScheduled(roomId: string): Promise<void>;
  /** Resolves when the room's next list of waiting messages is in. */
  nextScheduled(roomId: string): Promise<void>;
  /** The waiting-message commands say nothing themselves: the screen tells the outcome. */
  schedule(roomId: string, text: string, sendAt: number, replyToId?: string): Promise<ScheduleOutcome>;
  reschedule(roomId: string, id: string, change: { text?: string; sendAt?: number }): Promise<ScheduleOutcome>;
  cancelScheduled(roomId: string, id: string): Promise<ScheduleOutcome>;
  sendScheduled(roomId: string, id: string): Promise<ScheduleOutcome>;
  /** The field was emptied: what is written next is another message. */
  dropHeldId(roomId: string): void;
  /** The screen has dealt with `settledSchedule`. */
  ackSettledSchedule(roomId: string): void;
  openRoom(roomId: string): Promise<void>;
  /**
   * Has a message on screen's list, however old: with the latest ones when it is loaded there (an older
   * stretch closes), else in the older stretch around it (RoomState `range`), asked for in one request.
   * `signal` ends it at once, and the page that comes after that changes nothing. `beforeMerge` runs just
   * before the list changes to have the message; not when it is on the list already.
   */
  goTo(roomId: string, id: string, o?: { signal?: AbortSignal; beforeMerge?(): void }): Promise<Reach>;
  /**
   * The page before the older stretch that is open, else before the latest messages; resolves true when there
   * may be more. False can also mean that the page was dropped, as the reader had left that stretch when it
   * came. The page waits a moment for the originals its quotes lack, so that they join with it, and for `rest`
   * (the list stands still). `beforeMerge` runs just before the page joins the list.
   */
  loadOlder(roomId: string, beforeMerge?: () => void, rest?: () => Promise<void> | undefined): Promise<boolean>;
  /**
   * The page after the older stretch; resolves false once that has joined the latest messages, or none is open.
   * The originals and `beforeMerge` as for `loadOlder`: what joins can be above the reader too.
   */
  loadNewer(roomId: string, beforeMerge?: () => void): Promise<boolean>;
  /** Closes the older stretch: the latest messages show again. */
  toLatest(roomId: string): void;
  /**
   * Asks for the originals of quotes (`missingQuotes`) that are not being asked for already, and waits for those
   * that are; silent when it fails. Not once more for those that a page has just joined without, as they did not
   * come. `beforeMerge` runs just before each answer goes in: the quotes above the reader may grow.
   */
  loadQuotes(roomId: string, ids: string[], beforeMerge?: () => void): Promise<void>;
  /** Keeps a message of the older stretch for a reply to it, which outlives the stretch. */
  keepQuote(roomId: string, id: string): void;
  /** `silent`: the friend gets no push and no banner for it. It stays so through every retry. */
  send(roomId: string, text: string, replyToId?: string, opts?: { silent?: boolean }): boolean;
  /**
   * A message with files (already prepared). Shows the pending message(s) at once and queues the uploads; more
   * than 10 files become several messages. Returns the files that were not attached (too big / empty).
   */
  sendFiles(roomId: string, files: PreparedFile[], text: string, replyToId?: string, opts?: { silent?: boolean }): { refused: Refusal[] };
  /** Stop a message with files that is not confirmed yet and drop it. */
  cancelSend(roomId: string, id: string): void;
  retry(roomId: string, id: string): void;
  edit(roomId: string, id: string, text: string): boolean;
  unsend(roomId: string, id: string): boolean;
  typing(roomId: string): void;
  /** The room on screen (or null); drives presence and read receipts. */
  setViewing(roomId: string | null): void;
  markRead(roomId: string, seq: number): void;
  /** My notifications for a room: shown at once, put back with a toast if the server says no. */
  setNotify(roomId: string, notify: RoomSummary['notify']): Promise<void>;
}

/** The rooms list and who is online: new when the list is fetched again or an `online` frame arrives. */
export interface RoomsList {
  rooms: RoomSummary[] | null;
  roomsError: boolean;
  /** Rooms still missing a summary after the quiet retry. */
  staleRooms: readonly string[];
  isOnline(peer: Peer): boolean;
}

/** The loaded rooms and what moves with their messages (any message in any loaded room changes it). */
export interface RoomsData {
  states: Record<string, RoomState>;
  meta: Record<string, RoomMeta>;
  /** Where each message with files is (by message id); gone once the server acked it. */
  outboxStatus: Record<string, OutboxStatus>;
  /** Peers currently typing in the room. */
  typingUsers(roomId: string): string[];
  /** Per room, how many edits/unsends got a nack or no ack in time; grows by one per failure. */
  changeFailures: Record<string, number>;
  /** My messages that wait for their time in a room; empty until `loadScheduled`. */
  scheduled(roomId: string): readonly ScheduledMessage[];
  /** A schedule that had no answer and turned out to have worked: its words may still be in the field. */
  settledSchedule(roomId: string): { id: string; text: string } | undefined;
}

/**
 * The rooms in separate contexts, so each screen re-renders only with what it shows (a new message in
 * one room re-renders the chats list and the room, not the friends, activity or more tabs).
 */
const ActionsContext = createContext<RoomActions | null>(null);
const ListContext = createContext<RoomsList | null>(null);
const DataContext = createContext<RoomsData | null>(null);
/** Unread messages across all rooms (the chats tab's count): a number, so only a new count re-renders. */
const UnreadContext = createContext<number | null>(null);
/** Bumps on every `friends.changed` frame (and after a reconnect). */
const FriendsVersionContext = createContext<number | null>(null);
/** A friend list row's dot (lib/friends presenceByUser): changes only when someone's presence does. */
const PresenceContext = createContext<((peer: Peer) => boolean) | null>(null);

function need<T>(value: T | null, hook: string): T {
  if (value === null) throw new Error(`${hook} must be used inside <RoomsProvider>`);
  return value;
}

export const useRoomActions = (): RoomActions => need(useContext(ActionsContext), 'useRoomActions');
export const useRoomsList = (): RoomsList => need(useContext(ListContext), 'useRoomsList');
export const useRoomsData = (): RoomsData => need(useContext(DataContext), 'useRoomsData');
export const useTotalUnread = (): number => need(useContext(UnreadContext), 'useTotalUnread');
export const useFriendsVersion = (): number => need(useContext(FriendsVersionContext), 'useFriendsVersion');
/** Whether a friend shows online: their direct room's presence, else the friend list's own `online`. */
export const usePeerOnline = (): ((peer: Peer) => boolean) => need(useContext(PresenceContext), 'usePeerOnline');

function highestSeq(state: RoomState): number {
  let max = 0;
  for (const m of state.messages.values()) if (m.status === 'sent' && m.seq > max) max = m.seq;
  return max;
}

function oldestSeq(state: RoomState): number {
  let min = Number.POSITIVE_INFINITY;
  for (const m of state.messages.values()) if (m.status === 'sent' && m.seq < min) min = m.seq;
  return min;
}

/**
 * A room read from the device is loaded (and catching up, RoomMeta): older pages exist when its oldest
 * kept message is not the first.
 */
function hydratedMeta(states: Record<string, RoomState>): Record<string, RoomMeta> {
  const out: Record<string, RoomMeta> = {};
  for (const [roomId, s] of Object.entries(states)) {
    const oldest = oldestSeq(s);
    out[roomId] = { status: 'ready', hasMore: Number.isFinite(oldest) && oldest > 1, catchingUp: true };
  }
  return out;
}

/** Seed the members' cursors from the room summary (events only ever raise them). */
function seedMembers(state: RoomState, summary: RoomSummary): RoomState {
  const members = { ...state.members };
  for (const m of summary.members) {
    const cur = members[m.userId] ?? { lastReadSeq: 0, lastDeliveredSeq: 0 };
    members[m.userId] = {
      lastReadSeq: Math.max(cur.lastReadSeq, m.lastReadSeq),
      lastDeliveredSeq: Math.max(cur.lastDeliveredSeq, m.lastDeliveredSeq),
    };
  }
  return { ...state, members };
}

/**
 * The one holder of room state, the rooms list and the realtime frames for the signed-in user. It starts
 * from what the account's cache on this device holds (spec 7.3): those rooms count as loaded, so their
 * cursors go in the socket's first hello and what came since applies on top. Loaded rooms are saved back
 * after each change (debounced), and the last good rooms list is kept for when the network is down.
 */
export function RoomsProvider({ children }: { children: ReactNode }) {
  const { me, socket, status, subscribe, subscribeSendFailed, setCursorSource } = useSession();
  const local = useLocal();
  const localRef = useRef(local);
  localRef.current = local;
  // Read when an edit or unsend is asked for, so those functions stay the same as the socket comes and goes.
  const statusRef = useRef(status);
  statusRef.current = status;
  const [hydrated] = useState(() => local?.hydrated ?? { states: {}, rooms: null });

  const [rooms, setRooms] = useState<RoomSummary[] | null>(hydrated.rooms);
  const [roomsError, setRoomsError] = useState(false);
  const [staleRooms, setStaleRooms] = useState<string[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [friendsVersion, setFriendsVersion] = useState(0);
  const [pendingTexts] = useState(() => local?.pendingTexts ?? []);
  const [states, setStates] = useState(() => withPendingTexts(hydrated.states, pendingTexts, me.id));
  const [meta, setMetaState] = useState<Record<string, RoomMeta>>(() => hydratedMeta(hydrated.states));
  const [online, setOnline] = useState<Record<string, boolean>>({});
  const [typingMap, setTypingMap] = useState<Record<string, Record<string, true>>>({});
  const [changeFailures, setChangeFailures] = useState<Record<string, number>>({});
  const [outboxStatus, setOutboxStatus] = useState<Record<string, OutboxStatus>>({});

  const roomsRef = useRef<RoomSummary[] | null>(hydrated.rooms);
  /** The last list fetch failed (the list shown, if any, is the cached one). */
  const roomsFailed = useRef(false);
  const statesRef = useRef<Record<string, RoomState>>(states);
  const [hydratedIds] = useState(() => new Set(Object.keys(hydrated.states)));
  const loadedRef = useRef(hydratedIds);
  /** The cached rooms still waiting for their catch-up (RoomMeta `catchingUp`). */
  const [catchingUp] = useState(() => new Set(hydratedIds));
  const loadToken = useRef<Record<string, number>>({});
  const viewingRef = useRef<string | null>(null);
  const typingTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const typingThrottles = useRef(new Map<string, () => boolean>());
  const readBatchers = useRef(new Map<string, ReturnType<typeof createMaxBatcher>>());
  const latestRead = useRef<Record<string, number>>({});
  const latestDelivered = useRef<Record<string, number>>({});
  const refreshing = useRef<Promise<void> | null>(null);
  const refreshAgain = useRef(false);
  const unloadedRefreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Rooms with setNotify calls in flight: a list fetched meanwhile keeps showing what they show. */
  const notifyTracks = useRef(new Map<string, NotifyTrack>());
  const notifyCalls = useRef(0);
  /** Edits/unsends waiting for their ack, by message id. */
  const changeWaits = useRef(new Map<string, { roomId: string; timer: ReturnType<typeof setTimeout> }>());
  const meId = me.id;

  // Saves a loaded room (one still in the list) after it changed; nothing once the cache is closed.
  const saverRef = useRef<SnapshotSaver | null>(null);
  const db = local?.db ?? null;
  useEffect(() => {
    const saver = createSnapshotSaver(db, (roomId) =>
      loadedRef.current.has(roomId) && (roomsRef.current?.some((r) => r.id === roomId) ?? true) ? statesRef.current[roomId] : undefined,
    );
    saverRef.current = saver;
    return () => {
      // Leaving (the page stays): what changed is saved now. After a sign-out the cache is closed: nothing is.
      saver.flush();
      saver.dispose();
      if (saverRef.current === saver) saverRef.current = null;
    };
  }, [db]);

  // ---- state plumbing -------------------------------------------------------

  const currentRoom = useCallback((roomId: string) => statesRef.current[roomId], []);

  const update = useCallback((roomId: string, fn: (s: RoomState) => RoomState): RoomState => {
    const cur = statesRef.current[roomId] ?? emptyRoom();
    // Every message passes here on its way to the screen and the cache: a deleted account's files stop here.
    const { state: next, urls } = withoutFilesOf(fn(cur), deletedPeer(roomsRef.current?.find((r) => r.id === roomId)));
    forgetCopies(urls);
    // Preview URLs of my own pending files go when the server's copy replaces them, or they are cancelled.
    for (const url of releasedPreviewUrls(cur, next)) URL.revokeObjectURL(url);
    if (next !== cur || !statesRef.current[roomId]) {
      statesRef.current = { ...statesRef.current, [roomId]: next };
      setStates(statesRef.current);
      saverRef.current?.mark(roomId);
    }
    return next;
  }, []);

  const setMeta = useCallback((roomId: string, patch: Partial<RoomMeta>) => {
    setMetaState((m) => ({ ...m, [roomId]: { ...({ status: 'loading', hasMore: false } satisfies RoomMeta), ...m[roomId], ...patch } }));
  }, []);

  /** A cached room's catch-up is over (RoomMeta `catchingUp`); nothing for any other room. */
  const caughtUp = useCallback(
    (roomId: string) => {
      if (catchingUp.delete(roomId)) setMeta(roomId, { catchingUp: false });
    },
    [catchingUp, setMeta],
  );

  // ---- rooms list -----------------------------------------------------------

  const refreshRooms = useCallback((): Promise<void> => {
    if (refreshing.current) {
      refreshAgain.current = true;
      return refreshing.current;
    }
    const run = (async () => {
      do {
        refreshAgain.current = false;
        try {
          const entries = await api.rooms();
          const members = new Set(entries.map(r => r.id));
          const previous = new Map(roomsRef.current?.map(r => [r.id, r]));
          const unavailable: string[] = [];
          let list: RoomSummary[] = [];
          for (const entry of entries) {
            if ('unavailable' in entry) {
              unavailable.push(entry.id);
              const cached = previous.get(entry.id);
              if (cached) list.push(cached);
            } else list.push(entry);
          }
          unavailable.sort();
          setMissing(old => old.length === unavailable.length && old.every((id, i) => id === unavailable[i]) ? old : unavailable);
          // A confirmed loss of membership also invalidates an already open room and in-flight loads.
          const removed = Object.keys(statesRef.current).filter(id => !members.has(id));
          if (removed.length) {
            const next = { ...statesRef.current };
            for (const id of removed) {
              delete next[id];
              loadedRef.current.delete(id);
              catchingUp.delete(id);
              loadToken.current[id] = (loadToken.current[id] ?? 0) + 1;
              setMeta(id, { status: 'error', catchingUp: false });
            }
            statesRef.current = next;
            setStates(next);
          }
          for (const [roomId, track] of notifyTracks.current) list = withNotify(list, roomId, notifyShown(track));
          roomsRef.current = !list.length && unavailable.length ? null : list;
          roomsFailed.current = false;
          setRooms(roomsRef.current);
          setRoomsError(false);
          setOnline({});
          for (const r of list) if (deletedPeer(r) !== null && statesRef.current[r.id]) update(r.id, (s) => s);
          // Kept for an offline start; the rooms that left the list take their cache with them.
          const cache = localRef.current;
          if (cache?.db) void saveRoomList(cache.db, list, members);
          cache?.drafts.retain(members);
        } catch {
          // A list already shown (the cached one when offline) stays.
          roomsFailed.current = true;
          setRoomsError(true);
          break;
        }
      } while (refreshAgain.current);
    })().finally(() => {
      refreshing.current = null;
    });
    refreshing.current = run;
    return run;
  }, [catchingUp, setMeta, update]);

  // One silent retry per interruption. A changed membership list starts a new retry window.
  const staleList = roomsError && rooms !== null;
  useEffect(() => {
    if (!missing.length && !staleList) {
      setStaleRooms(old => old.length ? [] : old);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      await refreshRooms();
      if (!active) return;
      const ids = roomsFailed.current ? (roomsRef.current ?? []).map(r => r.id) : missing;
      setStaleRooms(ids);
    }, ROOM_RETRY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [missing, staleList, refreshRooms]);

  const setNotify = useCallback(async function change(roomId: string, notify: RoomSummary['notify']): Promise<void> {
    const show = (track: NotifyTrack) => {
      if (!roomsRef.current) return;
      roomsRef.current = withNotify(roomsRef.current, roomId, notifyShown(track));
      setRooms(roomsRef.current);
    };
    const listValue = roomsRef.current?.find((r) => r.id === roomId)?.notify;
    if (listValue === undefined) return; // not a room of mine (yet): nothing on screen to change
    const call = ++notifyCalls.current;
    // A new choice makes any failure toast for the room out of date.
    toast.dismiss(`notify:${roomId}`);
    const started = notifyStart(notifyTracks.current.get(roomId), listValue, call, notify);
    notifyTracks.current.set(roomId, started);
    show(started);
    let ok = true;
    try {
      await api.setRoomNotify(roomId, notify);
    } catch {
      ok = false;
    }
    // Back to the newest call still in flight, else to what the server last confirmed (lib/notifyTrack).
    const settled = notifySettle(notifyTracks.current.get(roomId) ?? started, call, ok);
    if (notifySettled(settled)) notifyTracks.current.delete(roomId);
    else notifyTracks.current.set(roomId, settled);
    show(settled);
    // One toast per room, only for the newest choice; its retry sends that choice again (lib/notifyTrack).
    const next = notifyToastAfter(settled, call, ok);
    if (next === 'dismiss') toast.dismiss(`notify:${roomId}`);
    else if (next === 'show') toast('ทำไม่สำเร็จ ลองอีกครั้ง', { id: `notify:${roomId}`, action: { label: 'ลองใหม่', onAction: () => void change(roomId, notify) } });
  }, []);

  // ---- delivered / read -----------------------------------------------------

  const sendDelivered = useCallback(
    (roomId: string, seq: number) => {
      if (seq <= (latestDelivered.current[roomId] ?? 0)) return;
      latestDelivered.current[roomId] = seq;
      socket.send({ t: 'delivered', roomId, seq });
    },
    [socket],
  );

  const markRead = useCallback(
    (roomId: string, seq: number) => {
      if (seq <= 0 || document.visibilityState !== 'visible' || viewingRef.current !== roomId) return;
      let b = readBatchers.current.get(roomId);
      if (!b) {
        b = createMaxBatcher(READ_BATCH_MS, (v) => {
          if (v <= (latestRead.current[roomId] ?? 0)) return;
          latestRead.current[roomId] = v;
          socket.send({ t: 'read', roomId, seq: v });
        });
        readBatchers.current.set(roomId, b);
      }
      b.push(seq);
    },
    [socket],
  );

  // ---- loading a room -------------------------------------------------------

  const load = useCallback(
    async (roomId: string): Promise<void> => {
      const token = (loadToken.current[roomId] ?? 0) + 1;
      loadToken.current[roomId] = token;
      loadedRef.current.delete(roomId);
      // Create the state now so events that arrive while loading are counted (as `seen`).
      update(roomId, (s) => s);
      setMeta(roomId, { status: 'loading' });
      try {
        // lastCursor first, then the history page: anything newer arrives as events.
        await refreshRooms();
        const summary = roomsRef.current?.find((r) => r.id === roomId);
        if (!summary) throw new Error('room_not_found');
        const messages = await api.history(roomId, { limit: PAGE });
        if (loadToken.current[roomId] !== token) return;
        const next = update(roomId, (s) => seedMembers(loadInitial(s, { cursor: summary.lastCursor, messages }), summary));
        loadedRef.current.add(roomId);
        saverRef.current?.mark(roomId);
        setMeta(roomId, { status: 'ready', hasMore: messages.length >= PAGE });
        if (next.stale) socket.resync({ [roomId]: next.cursor });
        const top = highestSeq(next);
        if (top > 0) sendDelivered(roomId, top);
      } catch {
        if (loadToken.current[roomId] === token) setMeta(roomId, { status: 'error' });
      }
    },
    [refreshRooms, setMeta, sendDelivered, socket, update],
  );

  const openRoom = useCallback(
    async (roomId: string): Promise<void> => {
      if (loadedRef.current.has(roomId)) return;
      await load(roomId);
    },
    [load],
  );

  const travel = useRoomTravel({ current: currentRoom, update, setMeta, loadToken, connected: status === 'open' });

  // ---- sending --------------------------------------------------------------

  const {
    scheduled, loadScheduled, nextScheduled, scheduledChanged, schedule, reschedule, cancelScheduled, sendScheduled, heldId, afterSend, dropHeldId, settledSchedule, ackSettledSchedule,
  } = useScheduled({ states, current: currentRoom, refreshRooms, connected: status === 'open', drafts: local?.drafts });

  const [unconfirmed] = useState(() => new Set(pendingTexts.map(item => item.id)));
  const confirmText = useCallback((id: string) => {
    if (unconfirmed.delete(id)) void db?.run('outbox.confirm', d => d.delete('outbox', id));
  }, [db, unconfirmed]);
  useTextRecovery(pendingTexts, rooms, status === 'open', update, confirmText, loadedRef);

  const send = useCallback(
    (roomId: string, text: string, replyToId?: string, opts?: { silent?: boolean }): boolean => {
      const t = text.trim();
      if (!t || t.length > MESSAGE_MAX) return false;
      // Time-ordered ids (spec 6.1); the words that may be scheduled already keep the id they have.
      const id = heldId(roomId, t) ?? uuidv7();
      const message = { id, roomId, text: t, ...(replyToId ? { replyToId } : {}), ...(opts?.silent ? { silent: true as const } : {}) };
      const item = { ...message, createdAt: Date.now() };
      const staged = localRef.current?.drafts.stage(item);
      update(roomId, s => addPending(s, { ...item, senderId: meId }));
      const submit = () => socket.sendChat({ t: 'send', ...message });
      if (staged) {
        unconfirmed.add(id);
        void staged.then(saved => {
          if (db?.closed || !statesRef.current[roomId]?.messages.has(id)) return;
          if (!saved) toast('เก็บข้อความค้างส่งในเครื่องไม่ได้', { id: 'outbox-unavailable' });
          submit();
        });
      } else submit();
      afterSend(roomId);
      return true;
    },
    [afterSend, db, heldId, meId, socket, unconfirmed, update],
  );

  // ---- messages with files: the outbox keeps the uploads, the store shows the pending message ----

  const outboxRef = useRef<Outbox | null>(null);
  if (outboxRef.current === null) {
    outboxRef.current = new Outbox({ upload: uploadOne, sendChat: (m) => socket.sendChat(m), newId: () => uuidv7() });
  }
  const outbox = outboxRef.current;

  useEffect(() => {
    return outbox.subscribe((entries) => {
      const next: Record<string, OutboxStatus> = {};
      for (const e of entries) {
        next[e.id] = e.status;
        if (e.status.kind === 'failed') update(e.roomId, (s) => markFailed(s, e.id));
      }
      setOutboxStatus(next);
    });
  }, [outbox, update]);

  const sendFiles = useCallback(
    (roomId: string, files: PreparedFile[], text: string, replyToId?: string, opts?: { silent?: boolean }): { refused: Refusal[] } => {
      const t = text.trim();
      if (t.length > MESSAGE_MAX) return { refused: [] };
      const res = outbox.enqueue(roomId, uuidv7(), files, t, { ...(replyToId ? { replyToId } : {}), silent: opts?.silent });
      for (const m of res.messages) {
        const attachments = toLocalAttachments(m.files, () => uuidv7());
        update(roomId, (s) =>
          addPending(s, { id: m.id, roomId, senderId: meId, text: m.text, silent: m.silent, ...(m.replyToId ? { replyToId: m.replyToId } : {}), ...(attachments.length > 0 ? { attachments } : {}) }),
        );
      }
      if (res.messages.length > 0) afterSend(roomId);
      return { refused: res.refused };
    },
    [afterSend, meId, outbox, update],
  );

  const cancelSend = useCallback(
    (roomId: string, id: string) => {
      outbox.cancel(id);
      update(roomId, (s) => removePending(s, id));
    },
    [outbox, update],
  );

  const retry = useCallback(
    (roomId: string, id: string) => {
      const m = statesRef.current[roomId]?.messages.get(id);
      if (!m || m.status !== 'failed' || m.text === null || !roomsRef.current?.some(r => r.id === roomId && r.canSend)) return;
      const queued = outbox.get(id);
      if (queued) {
        // A message with files: the outbox decides (storage_full is not offered again).
        if (queued.status.kind === 'failed' && queued.status.retryable) {
          update(roomId, (s) => markSending(s, id));
          outbox.retry(id);
        }
        return;
      }
      update(roomId, (s) => markSending(s, id));
      socket.sendChat({ t: 'send', roomId, id, text: m.text, ...(m.replyToId ? { replyToId: m.replyToId } : {}), ...(m.flags & SILENT ? { silent: true } : {}) });
    },
    [outbox, socket, update],
  );

  // ---- edit / unsend: no ack within the ack timeout, or a nack, shows a notice ----

  const settleChange = useCallback((id: string, ok: boolean) => {
    const wait = changeWaits.current.get(id);
    if (!wait) return;
    clearTimeout(wait.timer);
    changeWaits.current.delete(id);
    if (!ok) setChangeFailures((f) => ({ ...f, [wait.roomId]: (f[wait.roomId] ?? 0) + 1 }));
  }, []);

  const awaitChange = useCallback(
    (roomId: string, id: string) => {
      clearTimeout(changeWaits.current.get(id)?.timer);
      changeWaits.current.set(id, { roomId, timer: setTimeout(() => settleChange(id, false), ACK_TIMEOUT_MS) });
    },
    [settleChange],
  );

  const edit = useCallback(
    (roomId: string, id: string, text: string): boolean => {
      const t = text.trim();
      if (!t || t.length > MESSAGE_MAX || statusRef.current !== 'open') return false;
      awaitChange(roomId, id);
      socket.send({ t: 'edit', roomId, id, text: t });
      return true;
    },
    [awaitChange, socket],
  );

  const unsend = useCallback(
    (roomId: string, id: string): boolean => {
      if (statusRef.current !== 'open') return false;
      awaitChange(roomId, id);
      socket.send({ t: 'unsend', roomId, id });
      return true;
    },
    [awaitChange, socket],
  );

  const typing = useCallback(
    (roomId: string) => {
      let th = typingThrottles.current.get(roomId);
      if (!th) {
        th = createThrottle(TYPING_SEND_MS);
        typingThrottles.current.set(roomId, th);
      }
      if (th()) socket.send({ t: 'typing', roomId });
    },
    [socket],
  );

  const setViewing = useCallback(
    (roomId: string | null) => {
      viewingRef.current = roomId;
      socket.setActiveRoom(roomId);
      if (roomId !== null) void closeRoomNotifications(roomId);
    },
    [socket],
  );

  // ---- frames ---------------------------------------------------------------

  const showTyping = useCallback((roomId: string, userId: string) => {
    const key = `${roomId}:${userId}`;
    clearTimeout(typingTimers.current.get(key));
    setTypingMap((t) => ({ ...t, [roomId]: { ...t[roomId], [userId]: true } }));
    typingTimers.current.set(
      key,
      setTimeout(() => {
        typingTimers.current.delete(key);
        setTypingMap((t) => {
          const { [userId]: _gone, ...rest } = t[roomId] ?? {};
          return { ...t, [roomId]: rest };
        });
      }, TYPING_SHOW_MS),
    );
  }, []);

  const clearTyping = useCallback((roomId: string, userId: string) => {
    const key = `${roomId}:${userId}`;
    const timer = typingTimers.current.get(key);
    if (timer === undefined) return;
    clearTimeout(timer);
    typingTimers.current.delete(key);
    setTypingMap((t) => {
      const { [userId]: _gone, ...rest } = t[roomId] ?? {};
      return { ...t, [roomId]: rest };
    });
  }, []);

  const handleEvents = useCallback(
    (roomId: string, events: RoomEvent[]) => {
      let incoming = 0;
      for (const e of events) {
        // Read on another device of mine, or a message taken back: its notification goes too.
        if (e.kind === 'member.read' && e.userId === meId) void closeRoomNotifications(roomId);
        else if (e.kind === 'message.deleted') void closeRoomNotifications(roomId, e.id);
        if (e.kind !== 'message.created') continue;
        if (e.message.senderId === meId) confirmText(e.message.id);
        else {
          incoming = Math.max(incoming, e.message.seq);
          clearTyping(roomId, e.message.senderId);
        }
      }
      if (incoming > 0) sendDelivered(roomId, incoming);

      if (!statesRef.current[roomId]) {
        // A room that is not loaded: only the list (last message, unread) needs to catch up.
        clearTimeout(unloadedRefreshTimer.current);
        unloadedRefreshTimer.current = setTimeout(() => void refreshRooms(), 500);
        return;
      }
      const next = update(roomId, (s) => applyEvents(s, events));
      if (next.stale && loadedRef.current.has(roomId)) socket.resync({ [roomId]: next.cursor });
    },
    [clearTyping, confirmText, meId, refreshRooms, sendDelivered, socket, update],
  );

  useEffect(() => {
    const handler = (m: ServerMsg) => {
      switch (m.t) {
        case 'events':
          handleEvents(m.roomId, m.events);
          // A frame past a gap (a live event before the room's hello reply) does not end its catch-up:
          // the reply fills the gap, or the resync's does, or the wait runs out.
          if (!statesRef.current[m.roomId]?.stale) caughtUp(m.roomId);
          break;
        case 'reset':
          if (statesRef.current[m.roomId]) {
            update(m.roomId, resetRoom);
            void load(m.roomId);
          }
          caughtUp(m.roomId);
          break;
        case 'typing':
          if (m.userId !== meId) showTyping(m.roomId, m.userId);
          break;
        case 'online':
          setOnline((o) => ({ ...o, [m.userId]: m.online }));
          break;
        case 'scheduled.changed':
          scheduledChanged(m.roomId);
          break;
        case 'rooms.changed':
          void refreshRooms();
          break;
        case 'friends.changed':
          setFriendsVersion((v) => v + 1);
          // blocking or unblocking changes whether I may send
          void refreshRooms();
          break;
        case 'ack':
          settleChange(m.id, true);
          outbox.ack(m.id);
          confirmText(m.id);
          // My message is stored: show it as sent now, not only when its created event arrives.
          for (const [roomId, s] of Object.entries(statesRef.current)) {
            const local = s.messages.get(m.id);
            if (local && local.status !== 'sent') update(roomId, (st) => markAcked(st, m.id, m));
          }
          break;
        case 'nack':
          settleChange(m.id, false);
          if (m.reason === 'not_allowed') void refreshRooms();
          break;
        default:
          break;
      }
    };
    return subscribe(handler);
  }, [caughtUp, confirmText, handleEvents, load, meId, outbox, refreshRooms, scheduledChanged, settleChange, showTyping, subscribe, update]);

  useEffect(
    () =>
      subscribeSendFailed((id) => {
        outbox.sendFailed(id);
        for (const [roomId, s] of Object.entries(statesRef.current)) {
          if (s.messages.has(id)) update(roomId, (st) => markFailed(st, id));
        }
      }),
    [outbox, subscribeSendFailed, update],
  );

  // hello cursors: every loaded room
  useEffect(() => {
    setCursorSource(() => {
      const out: Record<string, number> = {};
      for (const id of loadedRef.current) {
        const s = statesRef.current[id];
        if (s) out[id] = s.cursor;
      }
      return out;
    });
  }, [setCursorSource]);

  // first load of the list
  useEffect(() => {
    void refreshRooms();
  }, [refreshRooms]);

  // Cached rooms the socket does not catch up start from what they have: at once when the socket fails
  // (an offline start), else CATCH_UP_WAIT_MS after the start, and again after it opened.
  useEffect(() => {
    if (catchingUp.size === 0) return;
    const giveUp = () => {
      for (const roomId of [...catchingUp]) caughtUp(roomId);
    };
    if (status === 'closed') {
      giveUp();
      return;
    }
    const timer = setTimeout(giveUp, CATCH_UP_WAIT_MS);
    return () => clearTimeout(timer);
  }, [status, catchingUp, caughtUp]);

  // On every open, the first included: re-send the latest delivered/read (a mark made while the socket
  // was not open went nowhere, and the batcher will not make it again; a cached room reads before the
  // socket even exists). After a reconnect also catch up the lists, and on the first open when the list
  // could not be fetched before it (an offline start shows the cached one).
  const wasOpen = useRef(false);
  useEffect(() => {
    if (status !== 'open') return;
    for (const f of resendFrames(latestDelivered.current, latestRead.current)) socket.send(f);
    if (wasOpen.current || roomsFailed.current) {
      void refreshRooms();
      setFriendsVersion((v) => v + 1);
    }
    wasOpen.current = true;
  }, [status, socket, refreshRooms]);

  useEffect(
    () => () => {
      clearTimeout(unloadedRefreshTimer.current);
      for (const t of typingTimers.current.values()) clearTimeout(t);
      for (const b of readBatchers.current.values()) b.cancel();
      for (const w of changeWaits.current.values()) clearTimeout(w.timer);
      for (const e of outbox.entries()) outbox.cancel(e.id);
      for (const s of Object.values(statesRef.current)) {
        for (const m of s.messages.values()) for (const a of m.localAttachments ?? []) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      }
    },
    [outbox],
  );

  const typingUsers = useCallback((roomId: string) => Object.keys(typingMap[roomId] ?? {}), [typingMap]);
  const isOnline = useCallback((peer: Peer) => online[peer.userId] ?? peer.online, [online]);
  const totalUnread = useMemo(() => sumUnread(rooms, states, meId), [rooms, states, meId]);
  // The app icon's number follows the list as soon as it is known (also on app open).
  const badge = useMemo(() => (rooms === null ? null : badgeCount(rooms, states, meId)), [rooms, states, meId]);
  useEffect(() => {
    if (badge !== null) setBadge(badge);
  }, [badge]);
  // A list fetched again (after any message in a room that is not loaded) keeps the same presence object
  // when nobody's presence changed, so the friends tab does not re-render for it.
  const presence = useSameEntries(useMemo(() => presenceByUser(rooms, online), [rooms, online]));
  const peerOnline = useCallback((peer: Peer) => presence[peer.userId] ?? peer.online, [presence]);
  const currentRooms = useCallback(() => roomsRef.current, []);

  const { react, display } = useReactionWrites(states, meId, status === 'open', update);
  const { loadPins, pin, unpin } = usePins({ current: currentRoom, online: status === 'open', update, refreshRooms });
  const actions = useMemo<RoomActions>(
    () => ({ refreshRooms, currentRooms, currentRoom, loadPins, pin, unpin, loadScheduled, nextScheduled, schedule, reschedule, cancelScheduled, sendScheduled, dropHeldId, ackSettledSchedule, openRoom, ...travel, send, sendFiles, cancelSend, retry, edit, unsend, typing, setViewing, markRead, setNotify, react }),
    [refreshRooms, currentRooms, currentRoom, loadPins, pin, unpin, loadScheduled, nextScheduled, schedule, reschedule, cancelScheduled, sendScheduled, dropHeldId, ackSettledSchedule, openRoom, travel, send, sendFiles, cancelSend, retry, edit, unsend, typing, setViewing, markRead, setNotify, react],
  );
  const list = useMemo<RoomsList>(() => ({ rooms, roomsError, staleRooms, isOnline }), [rooms, roomsError, staleRooms, isOnline]);
  const data = useMemo<RoomsData>(
    () => ({ states: display, meta, outboxStatus, typingUsers, changeFailures, scheduled, settledSchedule }),
    [display, meta, outboxStatus, typingUsers, changeFailures, scheduled, settledSchedule],
  );
  return (
    <ActionsContext.Provider value={actions}>
      <ListContext.Provider value={list}>
        <DataContext.Provider value={data}>
          <UnreadContext.Provider value={totalUnread}>
            <FriendsVersionContext.Provider value={friendsVersion}>
              <PresenceContext.Provider value={peerOnline}>{children}</PresenceContext.Provider>
            </FriendsVersionContext.Provider>
          </UnreadContext.Provider>
        </DataContext.Provider>
      </ListContext.Provider>
    </ActionsContext.Provider>
  );
}

/** `next`, or the object it equals entry for entry (from an earlier render), so a context made from it changes only with its entries. */
function useSameEntries<T>(next: Record<string, T>): Record<string, T> {
  const kept = useRef(next);
  if (kept.current !== next && !sameEntries(kept.current, next)) kept.current = next;
  return kept.current;
}
