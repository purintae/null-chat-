import { messageStatus, type PeerCursors } from '../../lib/messageStatus';
import { showsStatusLine } from '../../lib/room';
import type { TimelineItem } from '../../lib/timeline';
import type { RoomState } from '../../store';
import { MessageItem } from '../MessageItem';

/** One line of a message, at most `n` characters (a reply's quote, the reply bar). */
export function short(text: string | null, n = 60): string {
  const t = (text ?? '').replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

/**
 * The room's messages in order (spec 7.2): date separators ("วันนี้", "เมื่อวาน", a date), the
 * "ข้อความใหม่" line (ink text on an ink 25% rule; the room scrolls to it on open, by its id) and
 * the bubbles, 12 px apart between groups and 4 px inside one.
 */
export function Timeline(p: {
  items: TimelineItem[];
  state: RoomState;
  meId: string;
  peerName: string;
  cursors: PeerCursors;
  /** My latest message that is not unsent (`lastStatusId`): the only one with a status line. */
  statusId: string | null;
  highlight: string | null;
  onRetry(id: string): void;
  onJump(id: string): void;
  onOpenMenu(id: string, anchor: HTMLElement): void;
}) {
  const { state, meId, peerName } = p;
  return (
    <ul role="list">
      {p.items.map((item) => {
        if (item.kind === 'date') {
          return (
            <li key={item.key} className="pt-[12px] text-center text-caption font-bold text-sub">
              {item.label}
            </li>
          );
        }
        if (item.kind === 'unread') {
          return (
            <li key={item.key} id="unread-divider" className="flex items-center gap-2 pt-[12px]">
              <span aria-hidden className="h-px flex-1 bg-ink/25" />
              <span className="text-caption font-bold text-ink">ข้อความใหม่</span>
              <span aria-hidden className="h-px flex-1 bg-ink/25" />
            </li>
          );
        }
        const m = state.messages.get(item.id);
        if (!m) return null;
        const mine = m.senderId === meId;
        const orig = m.replyToId ? state.messages.get(m.replyToId) : undefined;
        const reply = m.replyToId
          ? {
              senderName: orig ? (orig.senderId === meId ? 'คุณ' : peerName) : '',
              text: orig ? short(orig.text) : null,
              deleted: orig ? orig.deletedAt !== null : false,
            }
          : null;
        const replyTo = m.replyToId;
        return (
          <li key={item.key}>
            <MessageItem
              message={m}
              mine={mine}
              groupStart={item.groupStart}
              showStatus={mine && showsStatusLine(m, p.statusId)}
              status={mine ? messageStatus(m, p.cursors) : null}
              reply={reply}
              highlighted={p.highlight === m.id}
              onRetry={() => p.onRetry(m.id)}
              onJumpToReply={() => replyTo && p.onJump(replyTo)}
              onOpenMenu={(anchor) => p.onOpenMenu(m.id, anchor)}
            />
          </li>
        );
      })}
    </ul>
  );
}
