import { useEffect, useRef } from 'react';
import { RECOVERY_BATCH } from '@/shared/limits';
import type { Message, RoomSummary } from '@/shared/protocol';
import { api } from '../api';
import { addPending, emptyRoom, markMissing, mergeMessages, removePending, type RoomState } from '../store';
import type { PendingText } from './db';

/** Restored texts are never socket queue entries. Without a snapshot the room must
 * still load its history normally, so keep hydrated.states (the hello set) intact. */
export function withPendingTexts(states: Record<string, RoomState>, pending: PendingText[], senderId: string) {
  const initial = { ...states };
  for (const item of pending) {
    initial[item.roomId] = addPending(initial[item.roomId] ?? emptyRoom(), { ...item, senderId }, 'checking');
  }
  return initial;
}

/**
 * The server has these texts. One older than everything loaded stays off the list, as does any while the room's
 * history is not in: paging back starts from the oldest message there, so what lies between would never load
 * (and nothing would show it: seqs have gaps anyway). Its "checking" row goes, and it comes with its own page.
 */
function takeConfirmed(state: RoomState, copies: Message[], loaded: boolean): RoomState {
  // Server messages come first in `order`, by seq. A loaded room without any has nothing older to miss.
  const first = state.messages.get(state.order[0] ?? '');
  const from = !loaded ? Infinity : first?.status === 'sent' ? first.seq : 0;
  const next = mergeMessages(state, copies.filter((m) => m.seq >= from));
  return copies.reduce((s, m) => removePending(s, m.id), next);
}

type Update = (roomId: string, change: (room: RoomState) => RoomState) => RoomState;

/** A lookup failure means unknown, not "send again". Reconnect or a delayed
 * recheck can resolve it. Neither path has access to the socket's send queue. */
export function useTextRecovery(
  pending: PendingText[],
  rooms: RoomSummary[] | null,
  connected: boolean,
  update: Update,
  confirm: (id: string) => void,
  /** The rooms whose history is in, as they are when an answer comes. */
  loaded: { readonly current: ReadonlySet<string> },
) {
  const checked = useRef(new Set<string>());
  useEffect(() => {
    if (!pending.length || !connected || !rooms) return;
    const available = new Set(rooms.map(r => r.id));
    const groups = new Map<string, string[]>();
    for (const { roomId, id } of pending) {
      if (checked.current.has(id) || !available.has(roomId)) continue;
      const ids = groups.get(roomId) ?? [];
      ids.push(id);
      groups.set(roomId, ids);
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function reconcile() {
      for (const [roomId, ids] of groups) {
        while (active && ids.length) {
          const batch = ids.slice(0, RECOVERY_BATCH);
          try {
            const copies = await api.sentTexts(roomId, batch);
            if (!active) return;
            if (!Array.isArray(copies)) throw new Error('missing_send_status');
            update(roomId, state => {
              let next = takeConfirmed(state, copies, loaded.current.has(roomId));
              for (const id of batch) next = markMissing(next, id);
              return next;
            });
            for (const id of batch) checked.current.add(id);
            for (const m of copies) confirm(m.id);
            ids.splice(0, batch.length);
          } catch {
            break;
          }
        }
        if (!ids.length) groups.delete(roomId);
      }
      if (active && groups.size) timer = setTimeout(reconcile, 10_000);
    }
    void reconcile();
    return () => { active = false; clearTimeout(timer); };
  }, [pending, rooms, connected, update, confirm, loaded]);
}
