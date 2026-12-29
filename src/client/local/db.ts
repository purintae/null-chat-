import { deleteDB, openDB, type DBSchema, type IDBPDatabase, type StoreKey, type StoreNames, type StoreValue } from 'idb';
import type { RoomSummary } from '@/shared/protocol';
import type { Me } from '@/shared/types';
import { safeStorage } from '../lib/storage';
import type { LocalMessage, PinnedState, RoomState } from '../store';

/**
 * The device's cache of one account (spec 7.1, 7.3): its own IndexedDB database, `nullchat:<userId>`, so
 * another account on the same device never opens it. Signing out (or being signed out) deletes it.
 */
export const DB_PREFIX = 'nullchat:';
const VERSION = 2;
/** The user ids that have (or may have) a database on this device: read where `indexedDB.databases()` is missing. */
export const ACCOUNTS_KEY = 'nc.accounts';
/** The account signed in here, whose cached Me an offline start opens. */
export const CURRENT_KEY = 'nc.current';
/** An open that takes longer than this (another tab blocking it) gives up: the app runs without the cache. */
export const OPEN_TIMEOUT_MS = 3000;

/** A server message as stored: only `sent` ones are, without the local-only fields. */
export type StoredMessage = Omit<LocalMessage, 'status' | 'localAttachments'>;
export interface StoredRoom {
  roomId: string;
  cursor: number;
  members: RoomState['members'];
  /** Missing when they were not known, or the room was saved before there were pins. */
  pins?: Pick<PinnedState, 'version' | 'items'> & { copies: Record<string, StoredMessage> };
}
/** A thumb as the bubble showed it: bytes, not a Blob (older Safari could not keep Blobs in IndexedDB). */
export interface StoredThumb {
  id: string;
  roomId: string;
  type: string;
  data: ArrayBuffer;
}

/** Only text and replies. Upload bytes and file captions belong to the upload queue. */
export interface PendingText {
  id: string;
  roomId: string;
  text: string;
  createdAt: number;
  replyToId?: string;
  /** So that "send again" after a reload is silent again. */
  silent?: true;
}

/**
 * A schedule nobody knows the fate of (useScheduled has the rules), and the words its id stands for: the draft beside
 * it can have changed since. The one place where words that may be waiting are kept: they were the draft's own.
 */
export interface HeldSchedule {
  id: string;
  text: string;
}
/** A room's draft; `held` only while there is one. */
export type StoredDraft = string | { text: string; held: HeldSchedule };

export interface LocalSchema extends DBSchema {
  outbox: { key: string; value: PendingText; indexes: { roomId: string } };
  rooms: { key: string; value: StoredRoom };
  messages: { key: [string, number]; value: StoredMessage };
  drafts: { key: string; value: StoredDraft };
  thumbs: { key: string; value: StoredThumb; indexes: { roomId: string } };
  meta: { key: 'me' | 'roomList'; value: Me | RoomSummary[] };
}

/** Every message of a room, as a key range of `messages`. */
export const roomRange = (roomId: string): IDBKeyRange => IDBKeyRange.bound([roomId, -Infinity], [roomId, Infinity]);

/**
 * Says why the cache failed, for Web Inspector on an iPhone: the operation and the error's name only
 * (never a message's text, a draft or a user id). The app goes on without the cache either way.
 */
export function warnFailed(op: string, err: unknown): void {
  const name = typeof (err as { name?: unknown } | null)?.name === 'string' ? (err as { name: string }).name : typeof err;
  console.warn('[local cache] IndexedDB failed:', op, name);
}

/** An error of our own, told by its name. */
export const failure = (name: string): Error => Object.assign(new Error(name), { name });

/**
 * A transaction's requests, settled together with `tx.done` (idb's pattern): a transaction that aborts
 * (a full disk, an I/O error) rejects the one awaited promise, never a request's own promise unhandled.
 * Each request is marked handled as it is added, so one awaited in between cannot strand the others.
 */
export function txRequests(done: Promise<void>): { add<T>(request: Promise<T>): Promise<T>; settled(): Promise<void> } {
  const all: Promise<unknown>[] = [];
  const add = <T>(request: Promise<T>): Promise<T> => {
    request.catch(() => {});
    all.push(request);
    return request;
  };
  add(done);
  return { add, settled: async () => void (await Promise.all(all)) };
}

/**
 * One read, settled with its transaction. (idb's `get` shortcut does not wait for a read's `tx.done`,
 * which it has already made, so an aborted read would leave that rejection unhandled.)
 */
export async function getOne<Name extends StoreNames<LocalSchema>>(
  db: IDBPDatabase<LocalSchema>,
  store: Name,
  key: StoreKey<LocalSchema, Name>,
): Promise<StoreValue<LocalSchema, Name> | undefined> {
  const tx = db.transaction(store, 'readonly');
  const [value] = await Promise.all([tx.store.get(key), tx.done]);
  return value;
}

const dbName = (userId: string) => `${DB_PREFIX}${userId}`;

/**
 * One account's open database. Once closed (signed out, or another tab is deleting or upgrading it) it is
 * never opened again from here: every read and write through it is a no-op, so a late debounce, a flush on
 * unmount or a thumb store resolving after sign-out can not bring a wiped database back.
 */
export class AccountDb {
  private isClosed = false;
  private warned = false;
  private readonly closers = new Set<() => void>();

  constructor(
    readonly userId: string,
    private readonly db: IDBPDatabase<LocalSchema>,
  ) {}

  get closed(): boolean {
    return this.isClosed;
  }

  /**
   * Runs `fn` (named `op` for the warning) on the open database; undefined once closed, or when IndexedDB
   * fails (quota, private mode, an aborted transaction), which is told once per handle.
   */
  async run<T>(op: string, fn: (db: IDBPDatabase<LocalSchema>) => Promise<T>): Promise<T | undefined> {
    if (this.isClosed) return undefined;
    try {
      return await fn(this.db);
    } catch (err) {
      // A write cut off by sign-out (the handle closed under it) is no failure.
      if (!this.isClosed && !this.warned) {
        this.warned = true;
        warnFailed(op, err);
      }
      return undefined;
    }
  }

  /** `fn` runs once when the handle closes (pending debounced writes are cancelled there). */
  onClose(fn: () => void): () => void {
    if (this.isClosed) {
      fn();
      return () => {};
    }
    this.closers.add(fn);
    return () => this.closers.delete(fn);
  }

  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    for (const fn of [...this.closers]) {
      try {
        fn();
      } catch {
        // one canceller failing must not keep the handle open
      }
    }
    this.closers.clear();
    this.db.close();
  }
}

function idb(): IDBFactory | null {
  try {
    return typeof indexedDB === 'undefined' ? null : (indexedDB ?? null);
  } catch {
    return null; // a SecurityError where the browser blocks site data
  }
}

/** Opens (creating if needed) the account's database. Rejects when IndexedDB is missing, fails or stays blocked. */
export async function openAccountDb(userId: string): Promise<AccountDb> {
  if (!idb()) {
    const err = failure('IndexedDBMissing');
    warnFailed('open', err);
    throw err;
  }
  // Listed before the open: a database that gets created is always one a later wipe can find.
  addAccount(userId);
  let account: AccountDb | null = null;
  let leave = false;
  const opening = openDB<LocalSchema>(dbName(userId), VERSION, {
    upgrade(db, oldVersion) {
      db.createObjectStore('outbox', { keyPath: 'id' }).createIndex('roomId', 'roomId');
      if (oldVersion >= 1) return;
      db.createObjectStore('rooms', { keyPath: 'roomId' });
      db.createObjectStore('messages', { keyPath: ['roomId', 'seq'] });
      db.createObjectStore('drafts');
      db.createObjectStore('thumbs', { keyPath: 'id' }).createIndex('roomId', 'roomId');
      db.createObjectStore('meta');
    },
    // Another tab deletes (signs this account out) or upgrades it: let go at once and stop writing.
    blocking() {
      if (account) account.close();
      else leave = true;
    },
    terminated() {
      if (account) account.close();
      else leave = true;
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(failure('OpenTimeout')), OPEN_TIMEOUT_MS);
  });
  try {
    const db = await Promise.race([opening, timeout]);
    account = new AccountDb(userId, db);
    if (leave) account.close();
    return account;
  } catch (err) {
    warnFailed('open', err);
    // An open that finishes after we gave up is closed at once.
    opening.then(
      (db) => db.close(),
      () => {},
    );
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ---- the accounts on this device (localStorage, through safeStorage) ----

function readAccounts(): string[] {
  try {
    const raw: unknown = JSON.parse(safeStorage('local').getItem(ACCOUNTS_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeAccounts(ids: string[]): void {
  try {
    if (ids.length === 0) safeStorage('local').removeItem(ACCOUNTS_KEY);
    else safeStorage('local').setItem(ACCOUNTS_KEY, JSON.stringify(ids));
  } catch {
    // full or blocked: `indexedDB.databases()` still finds the database where it exists
  }
}

function addAccount(userId: string): void {
  const ids = readAccounts();
  if (!ids.includes(userId)) writeAccounts([...ids, userId]);
}

export function setCurrentAccount(userId: string): void {
  try {
    safeStorage('local').setItem(CURRENT_KEY, userId);
  } catch {
    // no offline start from the cache, that is all
  }
}

export function currentAccount(): string | null {
  try {
    return safeStorage('local').getItem(CURRENT_KEY) || null;
  } catch {
    return null;
  }
}

/** Every per-account key in localStorage starts with this (none is device-level). */
export const accountKeyPrefix = (userId: string): string => `nc.${userId}.`;

/** The account's keys in localStorage go at once: its listing, `nc.current` when it is this one, and `nc.<id>.*`. */
function forgetAccount(userId: string): void {
  writeAccounts(readAccounts().filter((id) => id !== userId));
  const storage = safeStorage('local') as ReturnType<typeof safeStorage> & Partial<Pick<Storage, 'key' | 'length'>>;
  try {
    if (storage.getItem(CURRENT_KEY) === userId) storage.removeItem(CURRENT_KEY);
    const prefix = accountKeyPrefix(userId);
    const keys: string[] = [];
    for (let i = 0; i < (storage.length ?? 0); i++) {
      const k = storage.key?.(i);
      if (k?.startsWith(prefix)) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
  } catch {
    // storage blocked: nothing was kept there either
  }
}

/**
 * Removes the account's data from this device: its localStorage keys at once, then its database. Resolves
 * when the database is gone; another tab holding it open (and not letting go) can hold that up, so the
 * signed-out screen never waits for it.
 */
export async function wipeAccount(userId: string): Promise<void> {
  forgetAccount(userId);
  if (!idb()) return;
  try {
    await deleteDB(dbName(userId));
  } catch {
    // nothing to delete, or IndexedDB failing: nothing readable is left either
  }
}

async function accountsOnDevice(): Promise<Set<string>> {
  const ids = new Set(readAccounts());
  const factory = idb();
  if (factory && typeof factory.databases === 'function') {
    try {
      for (const d of await factory.databases()) if (d.name?.startsWith(DB_PREFIX)) ids.add(d.name.slice(DB_PREFIX.length));
    } catch {
      // the listing in localStorage is what there is
    }
  }
  return ids;
}

/** Wipes every account on this device but `keepUserId` (signing in as someone means no one else's data stays). */
export async function wipeOtherAccounts(keepUserId: string): Promise<void> {
  const ids = await accountsOnDevice();
  ids.delete(keepUserId);
  await Promise.all([...ids].map((id) => wipeAccount(id)));
}

/** Nobody is signed in (a 401 at start): no account's data may stay. */
export async function wipeAllAccounts(): Promise<void> {
  try {
    safeStorage('local').removeItem(CURRENT_KEY);
  } catch {
    // blocked storage kept nothing
  }
  const ids = await accountsOnDevice();
  await Promise.all([...ids].map((id) => wipeAccount(id)));
}
