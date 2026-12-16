import type { LocalMessage, RoomState } from '../store';

export type MsgStatus = 'checking' | 'sending' | 'failed' | 'sent' | 'delivered' | 'read';

export const statusText: Record<MsgStatus, string> = {
  checking: 'รอตรวจสอบสถานะการส่ง',
  sending: 'กำลังส่ง',
  failed: 'ส่งไม่สำเร็จ',
  sent: 'ส่งแล้ว',
  delivered: 'ถึงแล้ว',
  read: 'อ่านแล้ว',
};

export interface PeerCursors {
  lastReadSeq: number;
  lastDeliveredSeq: number;
}

/** The other members' cursors; with several peers a message counts once every one of them passed it. */
export function peerCursors(members: RoomState['members'], meId: string): PeerCursors {
  const others = Object.entries(members).filter(([id]) => id !== meId).map(([, c]) => c);
  if (others.length === 0) return { lastReadSeq: 0, lastDeliveredSeq: 0 };
  return {
    lastReadSeq: Math.min(...others.map((c) => c.lastReadSeq)),
    lastDeliveredSeq: Math.min(...others.map((c) => c.lastDeliveredSeq)),
  };
}

/**
 * Status of one of my messages: local state first, then the peer's cursors
 * against its seq. An unsent (tombstoned) message shows none.
 */
export function messageStatus(m: Pick<LocalMessage, 'status' | 'seq' | 'deletedAt'>, peer: PeerCursors): MsgStatus | null {
  if (m.deletedAt !== null) return null;
  if (m.status === 'checking') return 'checking';
  if (m.status === 'sending') return 'sending';
  if (m.status === 'failed') return 'failed';
  if (m.seq <= peer.lastReadSeq) return 'read';
  if (m.seq <= peer.lastDeliveredSeq) return 'delivered';
  return 'sent';
}

/** Id of my latest message that is not unsent: the only one that shows a status line. */
export function lastStatusId(
  messages: Pick<LocalMessage, 'id' | 'senderId' | 'deletedAt'>[],
  meId: string,
): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.senderId === meId && m.deletedAt === null) return m.id;
  }
  return null;
}
