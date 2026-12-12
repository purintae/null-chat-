import type { Me } from '@/shared/types';
import { ApiError } from '../api';
import type { LocalAccount } from './context';
import { currentAccount, openAccountDb, setCurrentAccount, wipeAccount, wipeAllAccounts, wipeOtherAccounts, type AccountDb } from './db';
import { DraftStore, loadDrafts } from './drafts';
import { loadMe, loadRoomList, loadRoomSnapshots, saveMe } from './persist';

export type { LocalAccount } from './context';

/**
 * Opens the account's cache and reads what it holds (rooms, the rooms list, drafts). IndexedDB missing,
 * failing or blocked never stops sign-in or chat: the account then runs without a cache (`db` null).
 */
export async function openLocalAccount(userId: string): Promise<LocalAccount> {
  let db: AccountDb;
  try {
    db = await openAccountDb(userId);
  } catch {
    return accountWithoutCache(userId);
  }
  const [states, rooms, drafts] = await Promise.all([loadRoomSnapshots(db), loadRoomList(db), loadDrafts(db)]);
  return account(userId, db, new DraftStore(db, drafts), { states, rooms });
}

/** The account with nothing on the device (`db` null): drafts live in memory for the session. */
export function accountWithoutCache(userId: string): LocalAccount {
  return account(userId, null, new DraftStore(null), { states: {}, rooms: null });
}

function account(userId: string, db: AccountDb | null, drafts: DraftStore, hydrated: LocalAccount['hydrated']): LocalAccount {
  return {
    userId,
    db,
    drafts,
    hydrated,
    close() {
      drafts.close();
      db?.close();
    },
  };
}

/**
 * Signed in (at start, by sign-in or sign-up): this is the device's account now, every other account's
 * data goes (started before this one's is read; not waited for), and Me is kept for an offline start.
 */
export async function enterAccount(me: Me): Promise<LocalAccount> {
  setCurrentAccount(me.id);
  void wipeOtherAccounts(me.id);
  const local = await openLocalAccount(me.id);
  if (local.db) void saveMe(local.db, me);
  return local;
}

/**
 * Signed out, or signed out from elsewhere: the handle closes and pending writes are cancelled first, then
 * the account's data is deleted. Resolves when it is gone; the signed-out screen does not wait for that.
 */
export function signOutLocal(local: LocalAccount): Promise<void> {
  local.close();
  return wipeAccount(local.userId);
}

export type Boot = { state: 'in'; me: Me; local: LocalAccount; offline: boolean } | { state: 'out' } | { state: 'error' };

/**
 * App start from `/api/me`: signed in → the other accounts go and this one's cache is read; 401 → nobody
 * is signed in here, so every account's data goes; anything else (offline, a server error) → signed in
 * from the cached Me of the account signed in here, offline, or "เชื่อมต่อไม่ได้" when there is none.
 */
export async function bootAccount(fetchMe: () => Promise<Me>): Promise<Boot> {
  let me: Me;
  try {
    me = await fetchMe();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      void wipeAllAccounts();
      return { state: 'out' };
    }
    const cached = await openCached();
    return cached ? { state: 'in', ...cached, offline: true } : { state: 'error' };
  }
  return { state: 'in', me, local: await enterAccount(me), offline: false };
}

async function openCached(): Promise<{ me: Me; local: LocalAccount } | null> {
  const userId = currentAccount();
  if (!userId) return null;
  const local = await openLocalAccount(userId);
  const me = local.db ? await loadMe(local.db) : null;
  if (!me || me.id !== userId) {
    local.close();
    return null;
  }
  return { me, local };
}
