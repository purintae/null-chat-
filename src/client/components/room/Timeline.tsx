import { useMemo, useState, type KeyboardEvent } from 'react';
import type { OutboxStatus } from '../../files/outbox';
import { messageSnippet } from '../../lib/media';
import { messageActions, rovingStop, rovingTarget } from '../../lib/messageActions';
import { messageStatus, type PeerCursors } from '../../lib/messageStatus';
import { showsStatusLine } from '../../lib/room';
import type { TimelineItem } from '../../lib/timeline';
import type { LocalMessage } from '../../store';
import type { OpenMedia } from '../AttachmentBubble';
import { MENU_HINT_ID, MessageItem } from '../MessageItem';

/**
 * The room's messages in order (spec 7.2): date separators ("วันนี้", "เมื่อวาน", a date), the
 * "ข้อความใหม่" line (ink text on an ink 25% rule; the room scrolls to it on open, by its id) and
 * the bubbles, 12 px apart between groups and 4 px inside one.
 *
 * Keyboard (spec 13): the list is one tab stop, a message (the last one focused, else the latest);
 * ArrowUp and ArrowDown move between messages, Home and End go to the first and the latest loaded.
 */
export function Timeline(p: {
  items: TimelineItem[];
  /** The messages of the stretch on screen, by id. */
  messages: ReadonlyMap<string, LocalMessage>;
  /** The message a reply is to, wherever this device has it; null: the room has no such message; undefined: not known. */
  original(id: string): LocalMessage | null | undefined;
  /** An older stretch keeps nothing on this device: neither do its pictures. */
  keepThumbs: boolean;
  meId: string;
  peerName: string;
  cursors: PeerCursors;
  /** My latest message that is not unsent (`lastStatusId`): the only one with a status line. */
  statusId: string | null;
  highlight: string | null;
  /** The search's result the room was taken to last, and the words it was found by. */
  found?: { id: string; words: string[] } | null;
  /** The room takes messages (not blocked or unfriended): reply, edit and unsend need it. */
  roomOpen: boolean;
  /** The message whose menu is open, lifted over the haze. */
  liftedId: string | null;
  /** The message being edited in the composer. */
  editingId: string | null;
  /** What each of my pending messages with files is doing, by message id. */
  outbox: Readonly<Record<string, OutboxStatus>>;
  onRetry(id: string): void;
  /** ✕ on a file being prepared or uploaded. */
  onCancel(id: string): void;
  /** A picture or video was tapped (`onOpenMedia(messageId, attachmentId)`). */
  onOpenMedia: OpenMedia;
  onJump(id: string): void;
  onOpenMenu(id: string, anchor: HTMLElement): void;
  onReply(id: string): void;
  onForward?(id: string): void;
}) {
  const { messages, meId, peerName } = p;
  const ids = useMemo(() => p.items.flatMap((item) => (item.kind === 'message' && messages.has(item.id) ? [item.id] : [])), [p.items, messages]);
  const [focused, setFocused] = useState<string | null>(null);
  const stop = rovingStop(ids, focused);

  function onKeyDown(e: KeyboardEvent<HTMLUListElement>) {
    const id = e.target instanceof HTMLElement ? e.target.dataset.msgId : undefined;
    if (!id || e.altKey || e.ctrlKey || e.metaKey) return;
    const next = rovingTarget(e.key, ids.indexOf(id), ids.length);
    if (next === null) return;
    e.preventDefault();
    const target = ids[next]!;
    setFocused(target);
    // Native focus scrolls the list just enough, kept clear of the bars by its scroll padding.
    document.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(target)}"]`)?.focus();
  }

  return (
    <>
      <p id={MENU_HINT_ID} hidden>
        กด Enter เพื่อเปิดตัวเลือกของข้อความ
      </p>
      <ul role="list" onKeyDown={onKeyDown}>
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
          const m = messages.get(item.id);
          if (!m) return null;
          const mine = m.senderId === meId;
          const orig = m.replyToId ? p.original(m.replyToId) : undefined;
          const reply = m.replyToId
            ? {
                senderName: orig ? (orig.senderId === meId ? 'คุณ' : peerName) : '',
                text: orig ? messageSnippet(orig) : null,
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
                words={p.found?.id === m.id ? p.found.words : undefined}
                actions={messageActions(m, { mine, roomOpen: p.roomOpen })}
                lifted={p.liftedId === m.id}
                editing={p.editingId === m.id}
                tabStop={stop === m.id}
                upload={p.outbox[m.id]}
                keepThumbs={p.keepThumbs}
                retryDisabled={!p.roomOpen}
                onRetry={() => p.onRetry(m.id)}
                onCancel={() => p.onCancel(m.id)}
                onOpenMedia={p.onOpenMedia}
                onJumpToReply={() => replyTo && p.onJump(replyTo)}
                onOpenMenu={(anchor) => p.onOpenMenu(m.id, anchor)}
                onSwipeReply={() => p.onReply(m.id)}
                onReply={() => p.onReply(m.id)}
                onForward={p.onForward && (() => p.onForward?.(m.id))}
                onFocused={() => setFocused(m.id)}
              />
            </li>
          );
        })}
      </ul>
    </>
  );
}
