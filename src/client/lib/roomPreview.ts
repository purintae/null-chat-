import type { RoomSummary } from '@/shared/protocol';
import type { Attachment } from '@/shared/files';
import type { LocalAttachment, LocalMessage, RoomState } from '../store';

/** What the chat list needs of a last message; a pending one carries its files as `localAttachments`. */
export type PreviewMessage = Pick<LocalMessage, 'text' | 'senderId' | 'deletedAt' | 'createdAt'> & {
  attachments?: Pick<Attachment, 'kind' | 'name'>[];
  localAttachments?: Pick<LocalAttachment, 'kind' | 'name'>[];
};

/**
 * Last message and unread count for the list; a loaded room is live, otherwise the server summary. So is
 * a loaded room the summary is newer than (a room read from the cache, before the socket caught it up).
 */
export function roomPreview(
  summary: RoomSummary,
  state: RoomState | undefined,
  meId: string,
): { lastMessage: PreviewMessage | null; unread: number } {
  if (!state || state.cursor === 0 || summary.lastCursor > state.cursor) return { lastMessage: summary.lastMessage, unread: summary.unread };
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
  // A caption wins; without one, what the files are (Figma: "รูป 3 รูป", "ไฟล์: <ชื่อไฟล์>").
  const text = (last.text ?? '').replace(/\s+/g, ' ').trim() || attachmentPhrase(last.attachments?.length ? last.attachments : (last.localAttachments ?? []));
  return last.senderId === meId ? `คุณ: ${text}` : text;
}

/** The chat list's words for a message's files, '' when it has none. The mixed and several-videos wordings are drafts. */
export function attachmentPhrase(files: readonly { kind: Attachment['kind']; name: string | null }[]): string {
  const n = files.length;
  if (n === 0) return '';
  const first = files[0]!;
  if (files.every((f) => f.kind === 'image')) return n === 1 ? 'รูป' : `รูป ${n} รูป`;
  if (files.every((f) => f.kind === 'video')) return n === 1 ? 'วิดีโอ' : `วิดีโอ ${n} รายการ`;
  if (files.every((f) => f.kind !== 'file')) return `รูปและวิดีโอ ${n} รายการ`;
  if (n === 1) return first.name ? `ไฟล์: ${first.name}` : 'ไฟล์';
  return `ไฟล์ ${n} รายการ`;
}

/** What a chat row says before a draft (Figma P12: with the colon, bold in ink, not red: it is no error). */
export const DRAFT_LABEL = 'แบบร่าง:';

/** A draft as the chat row shows it, on one line; null for none (whitespace only is none). */
export function draftPreview(text: string | undefined): string | null {
  const line = (text ?? '').replace(/\s+/g, ' ').trim();
  return line === '' ? null : line;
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
 * online, unread count, last message (or the draft in its place), time, muted. Comma-separated so
 * each part gets a pause.
 */
export function chatRowLabel(row: { name: string; online: boolean; unread: number; preview: string; draft?: string | null; time: string; muted: boolean }): string {
  return [
    row.name,
    row.online && 'ออนไลน์',
    row.unread > 0 && `ยังไม่อ่าน ${row.unread} ข้อความ`,
    row.draft ? `${DRAFT_LABEL} ${row.draft}` : row.preview,
    row.time,
    row.muted && 'ปิดแจ้งเตือนอยู่',
  ]
    .filter((part): part is string => typeof part === 'string' && part !== '')
    .join(', ');
}

/** The chat list's order: newest last message first, a room without messages last. */
export function sortRooms<T extends { lastMessage?: { createdAt: number } | null }>(rooms: T[]): T[] {
  return [...rooms].sort((a, b) => (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0));
}
