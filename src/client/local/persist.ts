import { FORWARD_NOTE } from '@/shared/forward';
import { singleReactions } from '@/shared/reactions';
import { LOCAL_MESSAGES_PER_ROOM } from '@/shared/limits';
import type { RoomSummary } from '@/shared/protocol';
import type { Me } from '@/shared/types';
import type { LocalMessage, RoomState } from '../store';
import { getOne, roomRange, txRequests, type AccountDb, type StoredMessage, type StoredRoom } from './db';

/** Writes wait this long after the last change (snapshots and drafts alike). */
export const SAVE_DEBOUNCE_MS = 500;

/** Runs `fn` when the page goes away or into the background, where a pending write must not be lost. */
export function onPageHide(fn: () => void): () => void {
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') fn();
  };
  addEventListener('pagehide', fn);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    removeEventListener('pagehide', fn);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/** A server message as stored: its local-only fields left out. */
function stored(m: LocalMessage): StoredMessage {
  const { status: _status, localAttachments: _local, ...rest } = m;
  return rest;
}

const mapValues = <A, B>(o: Record<string, A>, f: (a: A) => B): Record<string, B> => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));

/**
 * What a snapshot keeps of a room: the newest `LOCAL_MESSAGES_PER_ROOM` sent messages by seq. My own
 * messages that are not the server's copy yet (sending, failed, or acked while still holding their
 * local files) are left out; so are buffered ops and `stale`.
 */
function keptMessages(state: RoomState): LocalMessage[] {
  const kept = [...state.messages.values()]
    .filter((m) => m.status === 'sent' && m.seq > 0 && !m.localAttachments?.length)
    .sort((a, b) => b.seq - a.seq)
    .slice(0, LOCAL_MESSAGES_PER_ROOM);
  // Do not hydrate a note without its adjacent forwarded message at the cache boundary.
  if ((kept.at(-1)?.flags ?? 0) & FORWARD_NOTE) kept.pop();
  return kept;
}

/**
 * Stores the room as of `state` (spec 7.3): its newest messages, the cursor they were applied up to and
 * the members' read/delivered marks. It replaces the room's earlier rows, and the room's thumbs of any
 * message no longer kept, or whose files are gone, go with them.
 */
export async function saveRoomSnapshot(db: AccountDb, roomId: string, state: RoomState): Promise<void> {
  const kept = keptMessages(state);
  const files = new Set(kept.flatMap((m) => (m.filesGone ? [] : m.attachments.map((a) => a.id))));
  const { pins } = state;
  const room: StoredRoom = {
    roomId,
    cursor: state.cursor,
    members: state.members,
    // Whole messages, not only their ids: a pin is often older than what is kept above.
    ...(pins && { pins: { version: pins.version, items: pins.items, copies: mapValues(pins.copies, stored) } }),
  };
  await db.run('snapshot.save', async (d) => {
    const tx = d.transaction(['rooms', 'messages', 'thumbs'], 'readwrite');
    const req = txRequests(tx.done);
    const messages = tx.objectStore('messages');
    req.add(messages.delete(roomRange(roomId)));
    for (const m of kept) req.add(messages.put(stored(m)));
    req.add(tx.objectStore('rooms').put(room));
    const thumbs = tx.objectStore('thumbs');
    for (const id of await req.add(thumbs.index('roomId').getAllKeys(roomId))) if (!files.has(id)) req.add(thumbs.delete(id));
    await req.settled();
  });
}

/** Every stored room as state to start from: loaded, not stale, `seen` = `cursor`. */
export async function loadRoomSnapshots(db: AccountDb): Promise<Record<string, RoomState>> {
  const out = await db.run('snapshot.load', async (d) => {
    const tx = d.transaction(['rooms', 'messages'], 'readonly');
    const req = txRequests(tx.done);
    const states: Record<string, RoomState> = {};
    for (const room of await req.add(tx.objectStore('rooms').getAll())) {
      const rows = (await req.add(tx.objectStore('messages').getAll(roomRange(room.roomId)))).sort((a, b) => a.seq - b.seq);
      states[room.roomId] = {
        messages: new Map(rows.map((m) => [m.id, { ...m, ...(m.reactions && { reactions: singleReactions(m.reactions) }), status: 'sent' as const }])),
        order: rows.map((m) => m.id),
        cursor: room.cursor,
        seen: room.cursor,
        pendingOps: {},
        stale: false,
        members: room.members,
        ...(room.pins && { pins: { ...room.pins, copies: mapValues(room.pins.copies, (m) => ({ ...m, status: 'sent' as const })) } }),
      };
    }
    await req.settled();
    return states;
  });
  return out ?? {};
}

export async function saveMe(db: AccountDb, me: Me): Promise<void> {
  await db.run('me.save', (d) => d.put('meta', me, 'me'));
}

export async function loadMe(db: AccountDb): Promise<Me | null> {
  return ((await db.run('me.load', (d) => getOne(d, 'meta', 'me'))) as Me | undefined) ?? null;
}

/**
 * Keeps the latest good rooms list (shown when `/api/rooms` fails, so an offline start can open a room).
 * Prune only confirmed membership losses. A member can lack both a fresh and a cached summary.
 */
export async function saveRoomList(db: AccountDb, list: RoomSummary[], keep: ReadonlySet<string> = new Set(list.map(r => r.id))): Promise<void> {
  await db.run('roomList.save', async (d) => {
    const tx = d.transaction(['meta', 'rooms', 'messages', 'drafts', 'thumbs', 'outbox'], 'readwrite');
    const req = txRequests(tx.done);
    req.add(tx.objectStore('meta').put(list, 'roomList'));
    for (const roomId of await req.add(tx.objectStore('rooms').getAllKeys())) {
      if (keep.has(roomId)) continue;
      req.add(tx.objectStore('rooms').delete(roomId));
      req.add(tx.objectStore('messages').delete(roomRange(roomId)));
    }
    for (const roomId of await req.add(tx.objectStore('drafts').getAllKeys())) if (!keep.has(roomId)) req.add(tx.objectStore('drafts').delete(roomId));
    for (const name of ['thumbs', 'outbox'] as const) {
      const store = tx.objectStore(name);
      let cursor = await req.add(store.index('roomId').openKeyCursor());
      while (cursor) {
        if (!keep.has(cursor.key)) req.add(store.delete(cursor.primaryKey));
        cursor = await req.add(cursor.continue());
      }
    }
    await req.settled();
  });
}

export async function loadRoomList(db: AccountDb): Promise<RoomSummary[] | null> {
  return ((await db.run('roomList.load', (d) => getOne(d, 'meta', 'roomList'))) as RoomSummary[] | undefined) ?? null;
}

export interface SnapshotSaver {
  /** The room's state changed: save it after the debounce. */
  mark(roomId: string): void;
  /** Save what is marked now. */
  flush(): void;
  /** Stop: nothing marked is saved any more. */
  dispose(): void;
}

/**
 * Saves changed rooms `SAVE_DEBOUNCE_MS` after the last change, and at once when the page hides. `read`
 * gives the state to save, or undefined for a room that is not to be saved (not loaded). Closing the
 * database cancels whatever is pending.
 */
export function createSnapshotSaver(db: AccountDb | null, read: (roomId: string) => RoomState | undefined): SnapshotSaver {
  const dirty = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = db === null || db.closed;
  let offHide = () => {};
  let offClose = () => {};
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (done || !db) return;
    for (const roomId of dirty) {
      const state = read(roomId);
      if (state) void saveRoomSnapshot(db, roomId, state);
    }
    dirty.clear();
  };
  const dispose = () => {
    done = true;
    clearTimeout(timer);
    timer = undefined;
    dirty.clear();
    offHide();
    offClose();
  };
  if (!done && db) {
    offHide = onPageHide(flush);
    offClose = db.onClose(dispose);
  }
  return {
    mark(roomId) {
      if (done) return;
      dirty.add(roomId);
      clearTimeout(timer);
      timer = setTimeout(flush, SAVE_DEBOUNCE_MS);
    },
    flush,
    dispose,
  };
}
