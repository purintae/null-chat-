import { createContext, useContext } from 'react';
import type { RoomSummary } from '@/shared/protocol';
import type { RoomState } from '../store';
import type { AccountDb, PendingText } from './db';
import type { DraftStore } from './drafts';

/** The signed-in account's cache on this device, for one session (opened by `local/account`). */
export interface LocalAccount {
  userId: string;
  /** null: no cache this session (IndexedDB missing, failing or blocked); the app runs without it. */
  db: AccountDb | null;
  drafts: DraftStore;
  pendingTexts?: PendingText[];
  /** What was stored, read before the shell (and the socket's first hello). */
  hydrated: { states: Record<string, RoomState>; rooms: RoomSummary[] | null };
  /** Closes the database and cancels every pending write. */
  close(): void;
}

export const LocalContext = createContext<LocalAccount | null>(null);

/** The account's cache, or null outside a signed-in tree. */
export function useLocal(): LocalAccount | null {
  return useContext(LocalContext);
}
