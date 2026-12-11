import type { Message, RoomEvent } from '@/shared/protocol';

export type LocalMessage = Message & { status: 'sending' | 'sent' | 'failed' };

export interface RoomState {
  messages: Map<string, LocalMessage>;
  /** Message ids: server messages by seq, then local unsent ones in send order. */
  order: string[];
  cursor: number;
  /** A gap was seen: the app should `resync` this room (or reset it on a `reset` frame). */
  stale: boolean;
  members: Record<string, { lastReadSeq: number; lastDeliveredSeq: number }>;
}

export function emptyRoom(): RoomState {
  return { messages: new Map(), order: [], cursor: 0, stale: false, members: {} };
}

/** Drop everything so history can be reloaded (after a server `reset`). */
export function resetRoom(_state: RoomState): RoomState {
  return emptyRoom();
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
  msg: { id: string; roomId: string; senderId: string; text: string; replyToId?: string },
): RoomState {
  if (state.messages.has(msg.id)) return state;
  const local: LocalMessage = {
    id: msg.id,
    roomId: msg.roomId,
    seq: 0,
    senderId: msg.senderId,
    type: 'text',
    text: msg.text,
    entities: [],
    attachmentIds: [],
    replyToId: msg.replyToId ?? null,
    forwardedFrom: null,
    threadId: null,
    flags: 0,
    linkPreview: null,
    createdAt: Date.now(),
    editedAt: null,
    deletedAt: null,
    status: 'sending',
  };
  const messages = new Map(state.messages).set(msg.id, local);
  return { ...state, messages, order: [...state.order, msg.id] };
}

function setStatus(state: RoomState, id: string, from: LocalMessage['status'], to: LocalMessage['status']): RoomState {
  const m = state.messages.get(id);
  if (!m || m.status !== from) return state;
  return { ...state, messages: new Map(state.messages).set(id, { ...m, status: to }) };
}

/** nack or send timeout. Never downgrades a message the server already confirmed. */
export function markFailed(state: RoomState, id: string): RoomState {
  return setStatus(state, id, 'sending', 'failed');
}

/** "Send again" on a failed message. */
export function markSending(state: RoomState, id: string): RoomState {
  return setStatus(state, id, 'failed', 'sending');
}

/** Merge a page of history; does not touch the cursor. */
export function mergeMessages(state: RoomState, list: Message[]): RoomState {
  const messages = new Map(state.messages);
  let order = state.order;
  for (const m of list) {
    messages.set(m.id, { ...m, status: 'sent' });
    order = place(messages, order, m.id);
  }
  return { ...state, messages, order };
}

type Draft = { messages: Map<string, LocalMessage>; order: string[]; members: RoomState['members'] };

function applyOne(d: Draft, e: RoomEvent): void {
  switch (e.kind) {
    case 'message.created': {
      d.messages.set(e.message.id, { ...e.message, status: 'sent' });
      d.order = place(d.messages, d.order, e.message.id);
      return;
    }
    case 'message.edited': {
      const m = d.messages.get(e.id);
      if (m && m.deletedAt === null) d.messages.set(e.id, { ...m, text: e.text, entities: e.entities, editedAt: e.editedAt });
      return;
    }
    case 'message.deleted': {
      const m = d.messages.get(e.id);
      if (m) d.messages.set(e.id, { ...m, text: null, entities: [], attachmentIds: [], deletedAt: e.deletedAt });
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
  const d: Draft = { messages: new Map(state.messages), order: state.order, members: state.members };
  let cursor = state.cursor;
  let stale = false;
  for (const e of sorted) {
    if (e.cursor <= cursor) continue;
    if (e.cursor > cursor + 1) {
      stale = true;
      break;
    }
    applyOne(d, e);
    cursor = e.cursor;
  }
  if (cursor === state.cursor && stale === state.stale) return state;
  return { messages: d.messages, order: d.order, members: d.members, cursor, stale };
}
