import { isViewable, type Attachment, type LinkPreview } from './files';
import type { Message } from './protocol';

// Stored on each recipient's messages. No source room, author or message ID leaves the server.
export const FORWARDED = 1;
export const WITH_NOTE = 2;
export const FORWARD_NOTE = 4;
export const FORWARD_CONCURRENCY = 3;
export const FORWARD_TIMEOUT_MS = 10_000;
export interface Snapshot {
  text: string | null;
  attachments: Attachment[];
  linkPreview: LinkPreview | null;
  note: string;
}
export type StartForward = {
  messageId: string;
  attachmentId?: string;
  editedAt: number | null;
  text: string | null;
  note: string;
};
export type StartResult =
  { status: 'ready'; token: string } | { status: 'changed'; message: Message } | { status: 'deleted' | 'missing' };
export type ForwardResult =
  { status: 'sent' | 'failed' | 'missing' | 'unknown' | 'expired' } | { status: 'wait'; retryAfterMs: number };

export function selectedContent(m: Message, id?: string) {
  const attachments = id ? m.attachments.filter((a) => a.id === id && isViewable(a)) : m.attachments;
  const singleFromSet = !!id && m.attachments.length > 1;
  return { attachments, text: singleFromSet ? null : m.text, linkPreview: singleFromSet ? null : m.linkPreview };
}
