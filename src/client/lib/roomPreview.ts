import type { RoomSummary } from '@/shared/protocol';
import type { LocalMessage, RoomState } from '../store';

/** Last message and unread count for the list; a loaded room is live, otherwise the server summary. */
export function roomPreview(
  summary: RoomSummary,
  state: RoomState | undefined,
  meId: string,
): { lastMessage: Pick<LocalMessage, 'text' | 'senderId' | 'deletedAt' | 'createdAt'> | null; unread: number } {
  if (!state || state.cursor === 0) return { lastMessage: summary.lastMessage, unread: summary.unread };
  const lastId = state.order[state.order.length - 1];
  const last = lastId ? state.messages.get(lastId) : undefined;
  const readSeq = state.members[meId]?.lastReadSeq ?? 0;
  let unread = 0;
  for (const m of state.messages.values()) {
    if (m.status === 'sent' && m.senderId !== meId && m.seq > readSeq && m.deletedAt === null) unread++;
  }
  return { lastMessage: last ?? summary.lastMessage, unread };
}
