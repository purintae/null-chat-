import { ArrowUp, Clock, Copy, Ellipsis, Pencil, Reply, TriangleAlert, Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ScheduledMessage } from '@/shared/protocol';
import { copyText } from '../../lib/clipboard';
import { rowState, timeLabel } from '../../lib/schedule';
import { useNav } from '../../nav/NavProvider';
import { AnchorMenu, type AnchorItem } from '../../ui/AnchorMenu';
import { BottomSheet } from '../../ui/BottomSheet';
import { useConfirm } from '../../ui/confirm';
import { ListGroup } from '../../ui/ListGroup';
import { ROW_BOX, ROW_PRESSABLE } from '../../ui/ListRow';
import { toast } from '../../ui/toast';
import { useServerNow } from '../../useServerNow';
import { useMenuState } from './useMenuState';

/** Before the time that was set; one that waits has the time alone. */
const STATE_TEXT = { failed: 'ส่งไม่ได้ · ตั้งไว้', trying: 'กำลังลองส่ง · ตั้งไว้', checking: 'กำลังตรวจสอบ · ตั้งไว้', waiting: '' };

/** What can not be sent comes first, then by the time each goes out. */
const inOrder = (items: readonly ScheduledMessage[]): ScheduledMessage[] =>
  [...items].sort((a, b) => Number(b.state === 'failed') - Number(a.state === 'failed') || a.sendAt - b.sendAt || a.createdAt - b.createdAt);

/**
 * The room's messages that wait for their time (send options spec 4), each with a menu of what can be done with
 * it. What comes of a command is the asker's (useScheduledBar); only the question before a cancel is asked here.
 */
export default function ScheduledSheet({
  open,
  items,
  busy,
  online,
  roomOpen,
  onSend,
  onEdit,
  onChangeTime,
  onCancel,
  onClose,
  onClosed,
}: {
  open: boolean;
  items: readonly ScheduledMessage[];
  /** A command on this message waits for its answer: it takes no other. */
  busy(id: string): boolean;
  /** Offline there is nothing to do but copy. */
  online: boolean;
  /** The room takes messages. In a closed one a message can only be copied or cancelled. */
  roomOpen: boolean;
  onSend(m: ScheduledMessage): void;
  onEdit(m: ScheduledMessage): void;
  onChangeTime(m: ScheduledMessage): void;
  onCancel(m: ScheduledMessage): void;
  onClose(): void;
  /** It is off the screen. */
  onClosed(): void;
}) {
  const nav = useNav();
  const confirm = useConfirm();
  const now = useServerNow(60_000);
  const body = useRef<HTMLDivElement>(null);
  // The last one is gone: it stays to be seen while the sheet leaves.
  const [kept, setKept] = useState(items);
  if (items.length > 0 && items !== kept) setKept(items);

  const latest = useRef({ onClose });
  useLayoutEffect(() => {
    latest.current = { onClose };
  });
  /** The question that is on screen. */
  const asking = useRef<AbortController | null>(null);
  // Back takes the top layer away: the question, then the sheet; never the room under them.
  useEffect(() => nav.interceptBack?.(() => (asking.current ? asking.current.abort() : latest.current.onClose())), []);
  // It never outlives the list it is about.
  useEffect(() => () => asking.current?.abort(), []);
  // The last message went while this was still loading: a sheet that never opened does not close.
  useEffect(() => {
    if (!open) onClosed();
  }, []);

  async function askCancel(m: ScheduledMessage, row: HTMLElement) {
    if (asking.current) return;
    const question = new AbortController();
    asking.current = question;
    // The dialog gives the focus back to what had it when it was asked: the row, not the menu item that is about to go.
    row.focus({ preventScroll: true });
    const answer = await confirm({
      title: 'ยกเลิกข้อความที่รอส่ง',
      body: 'ข้อความนี้จะไม่ถูกส่ง และข้อความจะหายไป',
      confirmLabel: 'ยกเลิกข้อความ',
      cancelLabel: 'เก็บไว้',
      destructive: 'confirm',
      signal: question.signal,
    });
    asking.current = null;
    if (answer === true) onCancel(m);
  }

  const [menu, dispatch] = useMenuState();
  const chosen = kept.find((m) => m.id === menu?.id);
  // A message that went out takes its menu with it.
  const menuOpen = open && menu?.open === true && items.some((m) => m.id === menu.id);
  const openId = menu?.open ? menu.id : undefined;
  useEffect(() => {
    if (openId !== undefined && !menuOpen) dispatch({ type: 'close', id: openId });
  }, [openId, menuOpen]);

  // The row that had the focus is gone: the list takes it, or a key would go to nowhere.
  useEffect(() => {
    if (open && document.activeElement === document.body) body.current?.focus({ preventScroll: true });
  }, [open, items]);

  const commands = (m: ScheduledMessage, row: HTMLElement): AnchorItem[] => [
    ...(online && roomOpen
      ? [
          { key: 'send', label: 'ส่งเลย', icon: ArrowUp, onSelect: () => onSend(m) },
          { key: 'edit', label: 'แก้ข้อความ', icon: Pencil, onSelect: () => onEdit(m) },
          { key: 'time', label: 'เปลี่ยนเวลา', icon: Clock, onSelect: () => onChangeTime(m) },
        ]
      : []),
    { key: 'copy', label: 'คัดลอก', icon: Copy, onSelect: () => void copyText(m.text).then((ok) => toast(ok ? 'คัดลอกแล้ว' : 'ทำไม่สำเร็จ ลองอีกครั้ง')) },
    ...(online ? [{ key: 'cancel', label: 'ยกเลิกข้อความนี้', icon: Trash2, danger: true, onSelect: () => void askCancel(m, row) }] : []),
  ];

  return (
    <BottomSheet
      open={open}
      title="รอส่ง"
      onClose={onClose}
      onClosed={onClosed}
      // Before the rows, as in the sheet that picks a time: on ✕ a finger would see the ring as well.
      initialFocus={() => body.current}
    >
      <div ref={body} tabIndex={-1} data-scheduled-sheet className="outline-none">
        <ListGroup className="px-0!">
          {inOrder(kept).map((m) => {
            const state = rowState(m, now);
            const failed = state === 'failed';
            const off = busy(m.id);
            return (
              <li key={m.id}>
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen && menu.id === m.id}
                  // Not `disabled`: it would lose the focus, and most answers leave the row where it is.
                  aria-disabled={off || undefined}
                  onClick={(e) => {
                    if (open && !off) dispatch({ type: 'open', id: m.id, anchor: e.currentTarget });
                  }}
                  className={`${ROW_BOX} ${ROW_PRESSABLE} text-ink select-none aria-disabled:cursor-default aria-disabled:opacity-60`}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
                    <span className={`flex items-center gap-[6px] text-caption ${failed ? 'text-danger' : 'text-sub'}`}>
                      {failed && <TriangleAlert aria-hidden className="size-[1.2em] shrink-0" />}
                      {`${STATE_TEXT[state]}${timeLabel(m.sendAt, now)}`}
                    </span>
                    <span className="flex items-start gap-[6px] text-body leading-[1.6]">
                      {m.replyToId !== null && <Reply role="img" aria-label="ตอบกลับ" className="mt-[0.35em] size-[1em] shrink-0 text-sub" />}
                      {/* As in the search's results: far enough apart, and cut off, for the tall marks of a fourth line not to show. */}
                      <span className="-mt-[2px] line-clamp-3 min-w-0 pt-[2px] whitespace-pre-wrap [clip-path:inset(0_0_2px)] [overflow-wrap:anywhere]">{m.text}</span>
                    </span>
                  </span>
                  <Ellipsis aria-hidden className="size-[20px] shrink-0 text-sub" />
                </button>
              </li>
            );
          })}
        </ListGroup>
        {menu && chosen && (
          <AnchorMenu
            key={menu.id}
            anchor={menu.anchor}
            open={menuOpen}
            label="ตัวเลือกข้อความที่รอส่ง"
            side="bottom"
            items={commands(chosen, menu.anchor)}
            container={body.current ?? undefined}
            onClose={() => dispatch({ type: 'close', id: menu.id })}
            onClosed={() => dispatch({ type: 'closed', id: menu.id })}
          />
        )}
      </div>
    </BottomSheet>
  );
}
