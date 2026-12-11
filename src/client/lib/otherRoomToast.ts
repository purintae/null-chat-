import type { Message, RoomEvent, RoomSummary } from '@/shared/protocol';

/**
 * Whether an `events` frame is a new message worth a toast (spec 7.2: "ข้อความจากห้องอื่น"), and
 * which one. Only a live frame counts: the server fans each new event out on its own, while a
 * catch-up after a reconnect carries the room's missed history, which is no news. Never my own
 * message (sent from another of my devices), never for the room on screen or while the chat list
 * itself is showing, never for a room whose notifications are off or not known yet (no name to
 * show), and never while the app is in the background.
 */
export function otherRoomToast(i: {
  events: readonly RoomEvent[];
  roomId: string;
  meId: string;
  /** The room on the top page, if a room is on top. */
  openRoomId: string | null;
  /** The chats tab's root is on screen (no page over it). */
  chatsRootShowing: boolean;
  room: Pick<RoomSummary, 'notify'> | undefined;
  visible: boolean;
}): Message | null {
  if (i.events.length !== 1) return null;
  const e = i.events[0]!;
  if (e.kind !== 'message.created') return null;
  const m = e.message;
  if (m.senderId === i.meId || m.deletedAt !== null || !m.text) return null;
  if (!i.visible || i.chatsRootShowing || i.roomId === i.openRoomId) return null;
  if (i.room?.notify !== 'all') return null;
  return m;
}
