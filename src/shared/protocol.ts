import type { ReactionChange, ReactionState } from './reactions';
import type { Attachment, LinkPreview } from './files';
import type { Peer } from './types';

export type Entity = {
  kind: 'link' | 'mention' | 'bold';
  offset: number;
  length: number;
  url?: string;
  userId?: string;
};

/** `Message.flags` bit: sent without a push or banner. Bits 1, 2 and 4 belong to forwarding (shared/forward.ts). */
export const SILENT = 8;

export interface Message {
  id: string;
  roomId: string;
  seq: number;
  senderId: string;
  type: 'text' | 'attachment' | 'system';
  text: string | null;
  entities: Entity[];
  attachmentIds: string[];
  /** The files, in send order. Empty for text and for an unsent message. */
  attachments: Attachment[];
  replyToId: string | null;
  forwardedFrom: string | null;
  threadId: string | null;
  flags: number;
  /** Arrives after the message, with a `message.preview` event; null until then, or when the link has none. */
  linkPreview: LinkPreview | null;
  createdAt: number;
  reactions?: ReactionState;
  editedAt: number | null;
  deletedAt: number | null;
}

/**
 * A message waiting to be sent at `sendAt`, seen by its sender only. `sending`: the room is being asked to take
 * it; `unsure`: it was, and did not answer; `failed`: it is not tried again until the sender says so.
 */
export interface ScheduledMessage {
  id: string;
  roomId: string;
  text: string;
  replyToId: string | null;
  sendAt: number;
  createdAt: number;
  state: 'waiting' | 'sending' | 'unsure' | 'failed';
}

/** One page of a room search, newest first. */
export interface SearchResult {
  messages: Message[];
  more: boolean;
}

/** One pinned message: which, who pinned it and when. */
export interface PinRef {
  messageId: string;
  seq: number;
  by: string;
  at: number;
}

/** A room's pins, the one pinned longest first, and their messages in the same order. */
export interface RoomPins {
  /** The cursor of the event that last changed them; 0 when there never was one. */
  version: number;
  pins: PinRef[];
  messages: Message[];
}

export type RoomEvent =
  | { cursor: number; kind: 'message.reaction'; id: string; change: ReactionChange | null }
  | { cursor: number; kind: 'message.created'; message: Message }
  | { cursor: number; kind: 'message.edited'; id: string; text: string; entities: Entity[]; editedAt: number }
  | { cursor: number; kind: 'message.deleted'; id: string; deletedAt: number }
  /** The message's link preview changed (null: it has none any more). */
  | { cursor: number; kind: 'message.preview'; id: string; preview: LinkPreview | null }
  /** Every pin the room has now, without their content; `actor` is who changed them. */
  | { cursor: number; kind: 'room.pins'; pins: PinRef[]; actor: string }
  | { cursor: number; kind: 'member.read'; userId: string; seq: number }
  | { cursor: number; kind: 'member.delivered'; userId: string; seq: number };

export type ClientMsg =
  | { t: 'activity.view'; visible: boolean }
  | { t: 'hello'; cursors: Record<string, number> }
  | { t: 'send'; roomId: string; id: string; text: string; replyToId?: string; attachmentIds?: string[]; silent?: boolean }
  | { t: 'edit'; roomId: string; id: string; text: string }
  | { t: 'unsend'; roomId: string; id: string }
  | { t: 'read'; roomId: string; seq: number }
  | { t: 'delivered'; roomId: string; seq: number }
  | { t: 'typing'; roomId: string }
  | { t: 'presence'; visible: boolean; roomId: string | null }
  | { t: 'login.decide'; requestId: string; approve: boolean };

export type ServerMsg =
  | { t: 'ack'; id: string; seq: number; createdAt: number }
  | { t: 'nack'; id: string; reason: 'not_allowed' | 'too_long' | 'not_found' | 'invalid' }
  | { t: 'events'; roomId: string; events: RoomEvent[]; livePair?: boolean }
  | { t: 'reset'; roomId: string }
  | { t: 'typing'; roomId: string; userId: string }
  | { t: 'online'; userId: string; online: boolean }
  | { t: 'login.request'; requestId: string; deviceLabel: string; expiresAt: number }
  | { t: 'rooms.changed' }
  | { t: 'friends.changed' }
  /** The sender's own waiting messages in this room changed: load the list again. */
  | { t: 'scheduled.changed'; roomId: string }
  | { t: 'activity.changed' }
  | { t: 'activity.seen'; seenAt: number }
  /** The first frame on every socket: the server's clock, for countdowns on this device. */
  | { t: 'clock'; now: number };

/** WebSocket close codes used by the server. */
export const CLOSE_POLICY = 1008;
export const CLOSE_SESSION_REVOKED = 4001;

/** One row of the room list (`GET /api/rooms`). */
export interface RoomSummary {
  id: string;
  kind: 'direct' | 'group' | 'channel';
  peer: Peer | null;
  lastCursor: number;
  lastMessage: Message | null;
  unread: number;
  canSend: boolean;
  /** My own notification setting for this room. */
  notify: 'all' | 'none';
  /** True only when I blocked the peer; never reveals that the other side blocked me. */
  blockedByMe: boolean;
  members: { userId: string; lastReadSeq: number; lastDeliveredSeq: number; canSend: boolean }[];
}
