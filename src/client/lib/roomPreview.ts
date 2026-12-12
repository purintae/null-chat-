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

type Preview = ReturnType<typeof roomPreview>['lastMessage'];

/** The chat list's last-message line (spec 7.1), on one line: the row clamps it to two. */
export function previewText(last: Preview, meId: string): string {
  if (!last) return 'ยังไม่มีข้อความ ทักทายกันได้เลย';
  if (last.deletedAt !== null) return 'ยกเลิกข้อความแล้ว';
  const text = (last.text ?? '').replace(/\s+/g, ' ').trim();
  return last.senderId === meId ? `คุณ: ${text}` : text;
}

/** The chats tab's count: unread across every room, muted ones too (spec 6.4, like LINE). */
export function totalUnread(rooms: readonly RoomSummary[] | null, states: Readonly<Record<string, RoomState>>, meId: string): number {
  let total = 0;
  for (const r of rooms ?? []) total += roomPreview(r, states[r.id], meId).unread;
  return total;
}

/** The app icon's count (spec 7.5): unread across the rooms that notify; a muted room is left out. */
export function badgeCount(rooms: readonly RoomSummary[] | null, states: Readonly<Record<string, RoomState>>, meId: string): number {
  let total = 0;
  for (const r of rooms ?? []) if (r.notify === 'all') total += roomPreview(r, states[r.id], meId).unread;
  return total;
}

/** The list with one room's notification setting changed (the rest are the same objects). */
export function withNotify(rooms: RoomSummary[], roomId: string, notify: RoomSummary['notify']): RoomSummary[] {
  return rooms.map((r) => (r.id === roomId && r.notify !== notify ? { ...r, notify } : r));
}

/**
 * What a screen reader says for a chat row (the row's aria-label replaces its contents): name,
 * online, unread count, last message, time, muted. Comma-separated so each part gets a pause.
 */
export function chatRowLabel(row: { name: string; online: boolean; unread: number; preview: string; time: string; muted: boolean }): string {
  return [
    row.name,
    row.online && 'ออนไลน์',
    row.unread > 0 && `ยังไม่อ่าน ${row.unread} ข้อความ`,
    row.preview,
    row.time,
    row.muted && 'ปิดแจ้งเตือนอยู่',
  ]
    .filter((part): part is string => typeof part === 'string' && part !== '')
    .join(', ');
}
