import { FORWARD_NOTE, WITH_NOTE } from '@/shared/forward';
import { applyReaction, type ReactionState } from '@/shared/reactions';
import type { AttachmentKind } from '@/shared/files';
import type { Message, RoomEvent } from '@/shared/protocol';

/**
 * A file of my own message that the server has not confirmed yet. It has no server id: `localId` is only
 * for list keys. `previewUrl` is an object URL (the picture, or a video's poster; null when there is none)
 * that the app revokes when the server's copy replaces the pending message or it is cancelled.
 */
export interface LocalAttachment {
  localId: string;
  kind: AttachmentKind;
  mime: string;
  size: number;
  name: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  placeholder: string | null;
  previewUrl: string | null;
}

export type LocalMessage = Message & {
  status: 'sending' | 'sent' | 'failed' | 'checking';
  /** Only on my own pending message with files; gone once the server's copy replaces it. */
  localAttachments?: LocalAttachment[];
  /** Its sender's account was deleted, and its files with it (lib/deletedFiles). */
  filesGone?: true;
};

export interface PendingOp {
  reactionEvents?: Extract<RoomEvent, {kind: 'message.reaction'}>[];
  edit?: { text: string; entities: Message['entities']; editedAt: number };
  deletedAt?: number;
  /** The latest `message.preview` seen before the message (null clears it). */
  preview?: Message['linkPreview'];
}

export interface RoomState {
  messages: Map<string, LocalMessage>;
  /** Message ids: server messages by seq, then local unsent ones in send order. */
  order: string[];
  cursor: number;
  /** Highest cursor ever observed, including events dropped because of a gap. */
  seen: number;
  /** Edits/deletes that arrived before their message was in memory. */
  pendingOps: Record<string, PendingOp>;
  /** A gap was seen: the app should `resync` this room (or reset it on a `reset` frame). */
  stale: boolean;
  members: Record<string, { lastReadSeq: number; lastDeliveredSeq: number }>;
}

export function emptyRoom(): RoomState {
  return { messages: new Map(), order: [], cursor: 0, seen: 0, pendingOps: {}, stale: false, members: {} };
}

/** Drop everything so history can be reloaded (after a server `reset`). */
export function resetRoom(state: RoomState): RoomState {
  const messages = new Map<string, LocalMessage>();
  for (const [id, m] of state.messages) if (m.status !== 'sent') messages.set(id, m);
  return { ...emptyRoom(), messages, order: state.order.filter((id) => messages.has(id)) };
}

/** Local (unconfirmed) messages sort after every server message. */
function effSeq(m: LocalMessage | undefined): number {
  return !m || m.status !== 'sent' ? Number.POSITIVE_INFINITY : m.seq;
}

function place(messages: Map<string, LocalMessage>, order: string[], id: string): string[] {
  const next = order.filter((x) => x !== id);
  const seq = effSeq(messages.get(id));
  let i = next.length;
  while (i > 0 && effSeq(messages.get(next[i - 1]!)) > seq) i--;
  next.splice(i, 0, id);
  return next;
}

export function addPending(
  state: RoomState,
  msg: { id: string; roomId: string; senderId: string; text: string; replyToId?: string; attachments?: LocalAttachment[]; createdAt?: number },
  status: 'sending' | 'checking' = 'sending',
): RoomState {
  if (state.messages.has(msg.id)) return state;
  const local: LocalMessage = {
    id: msg.id,
    roomId: msg.roomId,
    seq: 0,
    senderId: msg.senderId,
    type: msg.attachments && msg.attachments.length > 0 ? 'attachment' : 'text',
    text: msg.text,
    entities: [],
    attachmentIds: [],
    attachments: [],
    replyToId: msg.replyToId ?? null,
    forwardedFrom: null,
    threadId: null,
    flags: 0,
    linkPreview: null,
    createdAt: msg.createdAt ?? Date.now(),
    editedAt: null,
    deletedAt: null,
    status,
    ...(msg.attachments && msg.attachments.length > 0 ? { localAttachments: msg.attachments } : {}),
  };
  const messages = new Map(state.messages).set(msg.id, local);
  return { ...state, messages, order: [...state.order, msg.id] };
}

/** Cancel: drops a message the server never confirmed. A confirmed one stays. */
export function removePending(state: RoomState, id: string): RoomState {
  const m = state.messages.get(id);
  if (!m || m.status === 'sent') return state;
  const messages = new Map(state.messages);
  messages.delete(id);
  return { ...state, messages, order: state.order.filter((x) => x !== id) };
}

/** Preview URLs that `prev` held and `next` no longer does (replaced by the server's copy, or cancelled): revoke them. */
export function releasedPreviewUrls(prev: RoomState, next: RoomState): string[] {
  const out: string[] = [];
  for (const [id, m] of prev.messages) {
    if (!m.localAttachments?.length) continue;
    if (next.messages.get(id)?.localAttachments?.length) continue;
    for (const a of m.localAttachments) if (a.previewUrl) out.push(a.previewUrl);
  }
  return out;
}

function setStatus(state: RoomState, id: string, from: LocalMessage['status'], to: LocalMessage['status']): RoomState {
  const m = state.messages.get(id);
  if (!m || m.status !== from) return state;
  return { ...state, messages: new Map(state.messages).set(id, { ...m, status: to }) };
}

/** Only an explicit, successful check may offer manual retry for a recovered text. */
export function markMissing(state: RoomState, id: string): RoomState {
  return setStatus(state, id, 'checking', 'failed');
}

/** nack or send timeout. Never downgrades a message the server already confirmed. */
export function markFailed(state: RoomState, id: string): RoomState {
  return setStatus(state, id, 'sending', 'failed');
}

/** "Send again" on a failed message. */
export function markSending(state: RoomState, id: string): RoomState {
  return setStatus(state, id, 'failed', 'sending');
}

/**
 * The server stored my message (its `ack`): it is `sent` with the ack's seq and
 * time right away, without waiting for the created event. A late ack after a
 * timeout also counts. The cursor moves only with events.
 */
export function markAcked(state: RoomState, id: string, ack: { seq: number; createdAt: number }): RoomState {
  const m = state.messages.get(id);
  if (!m || m.status === 'sent') return state;
  const messages = new Map(state.messages).set(id, { ...m, status: 'sent', seq: ack.seq, createdAt: ack.createdAt });
  return { ...state, messages, order: place(messages, state.order, id) };
}

function tombstone(m: LocalMessage, deletedAt: number): LocalMessage {
  return { ...m, reactions: undefined, text: null, entities: [], attachmentIds: [], attachments: [], linkPreview: null, deletedAt };
}

/**
 * The one way a server copy enters memory. Never regresses: a known delete wins,
 * and a newer known edit wins over an older server copy. A local sending/failed
 * copy is replaced (status becomes sent). Buffered edits/deletes are applied.
 */
function mergeServerCopy(
  existing: LocalMessage | undefined,
  incoming: Message,
  ops: Record<string, PendingOp>,
): { message: LocalMessage; ops: Record<string, PendingOp> } {
  let m: LocalMessage;
  if (existing && existing.deletedAt !== null) {
    m = existing;
  } else {
    m = { ...incoming, status: 'sent' };
    if (m.deletedAt === null && existing?.reactions && existing.reactions.version > (m.reactions?.version ?? 0)) {
      m.reactions = existing.reactions;
    }
    if (existing && (existing.editedAt ?? 0) > (incoming.editedAt ?? 0)) {
      m = { ...m, text: existing.text, entities: existing.entities, editedAt: existing.editedAt };
    }
    // A copy fetched before the `message.preview` event has no card: it must not drop the one already applied,
    // unless it is newer for this message (a later edit, which may have changed the link).
    if (
      existing && existing.status === 'sent' && existing.linkPreview !== null && incoming.linkPreview === null &&
      incoming.deletedAt === null && (incoming.editedAt ?? 0) <= (existing.editedAt ?? 0)
    ) {
      m = { ...m, linkPreview: existing.linkPreview };
    }
  }
  const op = ops[incoming.id];
  if (!op) return { message: m, ops };
  if (m.deletedAt === null) {
    for (const ev of op.reactionEvents ?? []) {
      if (ev.change) m = { ...m, reactions: applyReaction(m.reactions, ev.change, ev.cursor) };
    }
    if (op.edit && op.edit.editedAt > (m.editedAt ?? 0)) m = { ...m, ...op.edit };
    if (op.preview !== undefined) m = { ...m, linkPreview: op.preview };
    if (op.deletedAt !== undefined) m = tombstone(m, op.deletedAt);
  }
  const rest = { ...ops };
  delete rest[incoming.id];
  return { message: m, ops: rest };
}

/** Merge a page of history; does not touch the cursor. */
export function mergeMessages(state: RoomState, list: Message[]): RoomState {
  const messages = new Map(state.messages);
  let order = state.order;
  let pendingOps = state.pendingOps;
  for (const incoming of list) {
    const r = mergeServerCopy(messages.get(incoming.id), incoming, pendingOps);
    messages.set(incoming.id, r.message);
    pendingOps = r.ops;
    order = place(messages, order, incoming.id);
  }
  return { ...state, messages, order, pendingOps };
}

/**
 * First load / after `reset`. The app MUST read `RoomSummary.lastCursor` BEFORE
 * fetching the history page and pass it as `cursor`: anything newer arrives via
 * `hello` or live events and is applied idempotently.
 */
export function loadInitial(state: RoomState, init: { cursor: number; messages: Message[] }): RoomState {
  const merged = mergeMessages(state, init.messages);
  const cursor = Math.max(state.cursor, init.cursor);
  const seen = Math.max(state.seen, init.cursor);
  return { ...merged, cursor, seen, stale: cursor < seen };
}

type Draft = {
  messages: Map<string, LocalMessage>;
  order: string[];
  members: RoomState['members'];
  pendingOps: Record<string, PendingOp>;
};

function applyOne(d: Draft, e: RoomEvent): void {
  switch (e.kind) {
    case 'message.created': {
      const r = mergeServerCopy(d.messages.get(e.message.id), e.message, d.pendingOps);
      d.messages.set(e.message.id, r.message);
      d.pendingOps = r.ops;
      d.order = place(d.messages, d.order, e.message.id);
      return;
    }
    case 'message.reaction': {
      if (!e.change) return;
      const m = d.messages.get(e.id);
      if (!m) {
        const op = d.pendingOps[e.id] ?? {};
        d.pendingOps = { ...d.pendingOps, [e.id]: { ...op, reactionEvents: [...(op.reactionEvents ?? []), e] } };
      } else if (m.deletedAt === null) {
        d.messages.set(e.id, { ...m, reactions: applyReaction(m.reactions, e.change, e.cursor) });
      }
      return;
    }
    case 'message.edited': {
      const m = d.messages.get(e.id);
      if (!m) {
        const op = d.pendingOps[e.id] ?? {};
        if (!op.edit || e.editedAt > op.edit.editedAt) {
          d.pendingOps = { ...d.pendingOps, [e.id]: { ...op, edit: { text: e.text, entities: e.entities, editedAt: e.editedAt } } };
        }
      } else if (m.deletedAt === null && e.editedAt >= (m.editedAt ?? 0)) {
        d.messages.set(e.id, { ...m, text: e.text, entities: e.entities, editedAt: e.editedAt });
      }
      return;
    }
    case 'message.deleted': {
      const m = d.messages.get(e.id);
      if (m) d.messages.set(e.id, tombstone(m, e.deletedAt));
      else d.pendingOps = { ...d.pendingOps, [e.id]: { ...d.pendingOps[e.id], deletedAt: e.deletedAt } };
      return;
    }
    case 'message.preview': {
      const m = d.messages.get(e.id);
      // A local copy that is not the server's yet takes it when the server's copy arrives, like an early edit.
      if (!m || m.status !== 'sent') d.pendingOps = { ...d.pendingOps, [e.id]: { ...d.pendingOps[e.id], preview: e.preview } };
      else if (m.deletedAt === null) d.messages.set(e.id, { ...m, linkPreview: e.preview });
      return;
    }
    case 'member.read':
    case 'member.delivered': {
      const cur = d.members[e.userId] ?? { lastReadSeq: 0, lastDeliveredSeq: 0 };
      const key = e.kind === 'member.read' ? 'lastReadSeq' : 'lastDeliveredSeq';
      d.members = { ...d.members, [e.userId]: { ...cur, [key]: Math.max(cur[key], e.seq) } };
      return;
    }
  }
}

/**
 * Pure and idempotent. Applies events in cursor order while each is exactly
 * `cursor + 1`; stops at the first gap and flags the room `stale`.
 */
export function applyEvents(state: RoomState, events: RoomEvent[]): RoomState {
  const sorted = [...events].sort((a, b) => a.cursor - b.cursor);
  const d: Draft = { messages: new Map(state.messages), order: state.order, members: state.members, pendingOps: state.pendingOps };
  let cursor = state.cursor;
  let seen = state.seen;
  let gap = false;
  for (const [index, e] of sorted.entries()) {
    seen = Math.max(seen, e.cursor);
    if (gap || e.cursor <= cursor) continue;
    if (e.cursor > cursor + 1) {
      gap = true;
      continue;
    }
    // Keep the cursor before an incomplete forward. The regular gap recovery then requests both events.
    if (e.kind === 'message.created' && (e.message.flags & WITH_NOTE)) {
      const note = sorted[index + 1];
      if (note?.kind !== 'message.created' || note.cursor !== e.cursor + 1 || !(note.message.flags & FORWARD_NOTE)) {
        gap = true;
        continue;
      }
    }
    applyOne(d, e);
    cursor = e.cursor;
  }
  const stale = cursor < seen;
  if (cursor === state.cursor && seen === state.seen && stale === state.stale) return state;
  return { ...state, messages: d.messages, order: d.order, members: d.members, pendingOps: d.pendingOps, cursor, seen, stale };
}

/** HTTP confirmations can precede the room stream. Never advance the shared room cursor here. */
export function reconcileReactions(state: RoomState, id: string, reactions: ReactionState): RoomState {
  const m = state.messages.get(id);
  if (!m || m.deletedAt !== null || (m.reactions?.version ?? 0) >= reactions.version) return state;
  return { ...state, messages: new Map(state.messages).set(id, { ...m, reactions }) };
}
