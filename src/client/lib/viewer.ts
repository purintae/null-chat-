export { isViewable } from '@/shared/files';
import { isViewable, type Attachment } from '@/shared/files';
import type { LocalMessage } from '../store';
import { clockTime } from './format';
import { dateLabel } from './timeline';

/** One picture or video in the viewer: the server's file, and whose message it came with and when. */
export interface ViewerItem extends Attachment {
  messageId: string;
  senderId: string;
  createdAt: number;
}

/**
 * What the viewer pages through (R48, R61): the pictures and videos of the loaded room, in seq order and
 * then the order they were sent in a message. A message the server has not stored (no seq), one that
 * was unsent, files of a deleted account, and every other file (a PDF, HEIC served as octet-stream) are left out. `index` is where `startId` (an attachment id)
 * sits, -1 when it is not there.
 */
export function viewerItems(messages: readonly LocalMessage[], startId: string): { items: ViewerItem[]; index: number } {
  const items = messages
    .filter((m) => m.status === 'sent' && m.seq > 0 && m.deletedAt === null && !m.filesGone)
    .sort((a, b) => a.seq - b.seq)
    .flatMap((m) =>
      m.attachments
        .filter(isViewable)
        .map((a): ViewerItem => ({ ...a, messageId: m.id, senderId: m.senderId, createdAt: m.createdAt })),
    );
  return { items, index: items.findIndex((i) => i.id === startId) };
}

/** "วันนี้ 13:24": the day the room's date separators use, then the time of day. */
export function viewerStamp(ts: number, now: number): string {
  return `${dateLabel(ts, now)} ${clockTime(ts)}`;
}
