import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useLocal } from './context';
import { txRequests, type AccountDb, type HeldSchedule, type PendingText, type StoredDraft } from './db';
import { onPageHide, SAVE_DEBOUNCE_MS } from './persist';

const hasText = (text: string) => text.trim() !== '';

/**
 * Drafts by room (spec 7.3): what was typed and not sent. `get` is the latest typed text at once; the map
 * the chats list reads (`list`) and the database follow `SAVE_DEBOUNCE_MS` after the last change, or at
 * once on `flush` (leaving the room, the page hiding). Whitespace only is no draft. Closing (sign-out, or
 * another tab deleting the database) cancels what is pending; nothing is written after that.
 * The schedule that useScheduled holds in a room is in the draft's own record, so the two change in one write.
 */
export class DraftStore {
  private texts: Readonly<Record<string, string>>;
  private readonly pending = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  private readonly clearListeners = new Set<(roomId: string) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private readonly offHide: () => void;
  private readonly offClose: () => void;

  /** The schedule held in a room, asked at each write: as it was found, until useScheduled answers. */
  heldIn: (roomId: string) => HeldSchedule | undefined;

  constructor(
    private readonly db: AccountDb | null,
    initial: Record<string, string> = {},
    /** The schedules held when the app ended, by room. */
    readonly held: Readonly<Record<string, HeldSchedule>> = {},
  ) {
    this.texts = initial;
    this.heldIn = (roomId) => held[roomId];
    this.offHide = onPageHide(() => this.flush());
    this.offClose = db ? db.onClose(() => this.cancel()) : () => {};
  }

  /** The draft as last typed (pending or stored), '' for none. */
  get(roomId: string): string {
    return this.pending.get(roomId) ?? this.texts[roomId] ?? '';
  }

  /** The drafts the chats list shows: room id to text, only rooms with one. */
  list = (): Readonly<Record<string, string>> => this.texts;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  set(roomId: string, text: string): void {
    if (this.closed) return;
    this.pending.set(roomId, text);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), SAVE_DEBOUNCE_MS);
  }

  /** The schedule held in the room changed: written with the text as it is typed now. Resolves once it is on the device. */
  save(roomId: string): Promise<void> | undefined {
    if (this.closed) return;
    const text = this.get(roomId);
    this.pending.delete(roomId);
    return this.commit(roomId, text);
  }

  /** The same, once the step this is part of is over, unless that step writes the draft itself. */
  touch(roomId: string): void {
    if (this.closed) return;
    this.pending.set(roomId, this.get(roomId));
    setTimeout(() => this.flush(roomId));
  }

  /** One transaction replaces the draft with a recoverable send, and what was held beside it goes too. Start it before
   * the composer can accept the next draft. A late ack never touches the draft store. */
  stage(item: PendingText): Promise<boolean | undefined> | undefined {
    if (this.closed || !this.db) return;
    this.pending.delete(item.roomId);
    const next = { ...this.texts };
    delete next[item.roomId];
    this.publish(next);
    return this.db.run('outbox.stage', async d => {
      const tx = d.transaction(['drafts', 'outbox'], 'readwrite');
      const req = txRequests(tx.done);
      req.add(tx.objectStore('outbox').put(item));
      req.add(tx.objectStore('drafts').delete(item.roomId));
      await req.settled();
      return true;
    });
  }

  /** Sent: the draft goes at once. */
  clear(roomId: string): void {
    if (this.closed || (!this.pending.has(roomId) && !(roomId in this.texts))) return;
    this.pending.delete(roomId);
    this.commit(roomId, '');
    for (const fn of this.clearListeners) fn(roomId);
  }

  /** `fn` hears of a room whose draft was cleared, by whoever did it. */
  onCleared(fn: (roomId: string) => void): () => void {
    this.clearListeners.add(fn);
    return () => void this.clearListeners.delete(fn);
  }

  /** Writes what is pending now (one room, or all). */
  flush(roomId?: string): void {
    if (this.closed) return;
    const rooms = roomId === undefined ? [...this.pending.keys()] : this.pending.has(roomId) ? [roomId] : [];
    for (const id of rooms) {
      const text = this.pending.get(id)!;
      this.pending.delete(id);
      this.commit(id, text);
    }
    if (this.pending.size === 0) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  /** Drops the drafts of rooms that are not in the rooms list any more (the database does the same). */
  retain(roomIds: ReadonlySet<string>): void {
    for (const id of this.pending.keys()) if (!roomIds.has(id)) this.pending.delete(id);
    const next = Object.fromEntries(Object.entries(this.texts).filter(([id]) => roomIds.has(id)));
    if (Object.keys(next).length !== Object.keys(this.texts).length) this.publish(next);
  }

  close(): void {
    if (this.closed) return;
    this.cancel();
    this.closed = true;
    this.offHide();
    this.offClose();
  }

  private cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending.clear();
  }

  private commit(roomId: string, text: string): Promise<void> | undefined {
    const keep = hasText(text);
    if (keep ? this.texts[roomId] !== text : roomId in this.texts) {
      const next = { ...this.texts };
      if (keep) next[roomId] = text;
      else delete next[roomId];
      this.publish(next);
    }
    const held = this.heldIn(roomId);
    // idb's write shortcuts settle the request together with its transaction.
    return this.db?.run('drafts.write', async (d) => {
      if (held) await d.put('drafts', { text, held }, roomId);
      else if (keep) await d.put('drafts', text, roomId);
      else await d.delete('drafts', roomId);
    });
  }

  private publish(next: Record<string, string>): void {
    this.texts = next;
    for (const fn of this.listeners) fn();
  }
}

/** The records by room, each as `pick` reads it; without those it finds nothing in. */
async function loadRecords<T>(db: AccountDb, pick: (record: StoredDraft) => T | undefined): Promise<Record<string, T>> {
  const out = await db.run('drafts.load', async (d) => {
    const tx = d.transaction('drafts', 'readonly');
    const [keys, values] = await Promise.all([tx.store.getAllKeys(), tx.store.getAll(), tx.done]);
    const found: Record<string, T> = {};
    keys.forEach((k, i) => {
      const value = pick(values[i]!);
      if (value !== undefined) found[k] = value;
    });
    return found;
  });
  return out ?? {};
}

export const loadDrafts = (db: AccountDb): Promise<Record<string, string>> =>
  loadRecords(db, (record) => {
    const text = typeof record === 'string' ? record : record.text;
    return hasText(text) ? text : undefined;
  });

export const loadHeld = (db: AccountDb): Promise<Record<string, HeldSchedule>> =>
  loadRecords(db, (record) => (typeof record === 'string' ? undefined : record.held));

const NONE: Readonly<Record<string, string>> = {};
const noStore = () => () => {};

/** The drafts the chats list shows (empty outside a signed-in tree). */
export function useDrafts(): Readonly<Record<string, string>> {
  const store = useLocal()?.drafts ?? null;
  return useSyncExternalStore(store?.subscribe ?? noStore, store?.list ?? (() => NONE));
}

/**
 * The composer's text for a room, kept as a draft (spec 7.3): `[text, set, clear, clearIf]`. The text is React
 * state at once; `set` stores it after the debounce, `clear` (sent) deletes it at once. `clearIf` does so only
 * for a draft that still is what the caller means, and can be called long after: the room may have been left, or
 * opened anew, by then. Leaving the room (or switching to another) stores what is pending, so the chats list
 * shows it. Without an account context it is plain state.
 */
export function useDraft(roomId: string): [string, (text: string) => void, () => void, (still: (text: string) => boolean) => void] {
  const store = useLocal()?.drafts ?? null;
  const [state, setState] = useState(() => ({ roomId, text: store?.get(roomId) ?? '' }));
  let text = state.text;
  if (state.roomId !== roomId) {
    // Another room: its own draft.
    text = store?.get(roomId) ?? '';
    setState({ roomId, text });
  }
  const set = useCallback(
    (next: string) => {
      setState({ roomId, text: next });
      store?.set(roomId, next);
    },
    [roomId, store],
  );
  const clear = useCallback(() => {
    setState({ roomId, text: '' });
    store?.clear(roomId);
  }, [roomId, store]);
  const clearIf = useCallback(
    (still: (text: string) => boolean) => {
      // The store knows what the room's field holds now, this one or a later one.
      if (store && !still(store.get(roomId))) return;
      setState((s) => (s.roomId === roomId && still(s.text) ? { roomId, text: '' } : s));
      store?.clear(roomId);
    },
    [roomId, store],
  );
  // Cleared from elsewhere: by what the field of an earlier visit to the room began.
  useEffect(() => store?.onCleared((id) => void (id === roomId && setState({ roomId, text: '' }))), [roomId, store]);
  useEffect(() => () => store?.flush(roomId), [roomId, store]);
  return [text, set, clear, clearIf];
}
