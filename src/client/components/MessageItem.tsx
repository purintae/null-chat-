import { useLayoutEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { copyText } from '../lib/clipboard';
import { menuPlacement } from '../lib/menuPlacement';
import type { MsgStatus } from '../lib/messageStatus';
import { statusText } from '../lib/messageStatus';
import type { LocalMessage } from '../store';

export interface ReplyPreview {
  senderName: string;
  /** null when the original is not in memory yet. */
  text: string | null;
  deleted: boolean;
}

interface Props {
  message: LocalMessage;
  mine: boolean;
  /** False once the room is closed (block/unfriend): edit and unsend are hidden. */
  canChange: boolean;
  /** Only for my own messages. */
  status: MsgStatus | null;
  reply: ReplyPreview | null;
  highlighted: boolean;
  onReply(): void;
  onEdit(): void;
  onUnsend(): void;
  onRetry(): void;
  onJumpToReply(): void;
}

const LONG_PRESS_MS = 500;

function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
}

export function MessageItem({ message, mine, canChange, status, reply, highlighted, onReply, onEdit, onUnsend, onRetry, onJumpToReply }: Props) {
  const [menu, setMenu] = useState(false);
  const [menuUp, setMenuUp] = useState(false);
  const itemRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  // Keep the menu inside the visible message list: open it above the message
  // when there's no room below (e.g. the last message), else scroll it in.
  useLayoutEffect(() => {
    if (!menu) {
      setMenuUp(false);
      return;
    }
    const el = menuRef.current;
    const item = itemRef.current;
    if (!el || !item) return;
    const list = item.closest('[data-chat-scroller]');
    const box = list ? list.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const r = el.getBoundingClientRect();
    const where = menuPlacement({ menuTop: r.top, menuHeight: r.height, anchorTop: item.getBoundingClientRect().top }, box);
    if (where === 'up') setMenuUp(true);
    else if (where === 'scroll') el.scrollIntoView({ block: 'nearest' });
  }, [menu]);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const deleted = message.deletedAt !== null;
  const confirmed = message.status === 'sent';

  function startPress(e: React.PointerEvent) {
    if (e.pointerType === 'mouse') return;
    pressTimer.current = setTimeout(() => setMenu(true), LONG_PRESS_MS);
  }
  const endPress = () => clearTimeout(pressTimer.current);
  const close = () => setMenu(false);
  const act = (fn: () => void) => () => {
    close();
    fn();
  };

  return (
    <div ref={itemRef} id={`msg-${message.id}`} className={`group relative flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
      <div
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu(true);
        }}
        onPointerDown={startPress}
        onPointerUp={endPress}
        onPointerLeave={endPress}
        onPointerCancel={endPress}
        className={`max-w-[85%] select-text rounded-2xl px-3 py-2 ${
          mine ? 'bg-neutral-900 text-white' : 'bg-neutral-100 text-neutral-900'
        } ${highlighted ? 'ring-2 ring-amber-400' : ''}`}
      >
        {reply && !deleted && (
          <button
            type="button"
            onClick={onJumpToReply}
            className={`mb-1 block w-full rounded-md border-l-4 px-2 py-1 text-left text-xs ${
              mine ? 'border-white/60 bg-white/10' : 'border-neutral-400 bg-black/5'
            }`}
          >
            <span className="block font-medium">{reply.senderName}</span>
            <span className="line-clamp-2 block break-words">
              {reply.deleted ? 'ยกเลิกข้อความแล้ว' : (reply.text ?? 'ข้อความต้นทาง')}
            </span>
          </button>
        )}
        {deleted ? (
          <p className="italic opacity-70">ยกเลิกข้อความแล้ว</p>
        ) : (
          <p className="whitespace-pre-wrap break-words">{message.text}</p>
        )}
        <p className="mt-1 flex items-center justify-end gap-2 text-[11px] opacity-70">
          {!deleted && message.editedAt !== null && <span>(แก้ไขแล้ว)</span>}
          {confirmed && <time dateTime={new Date(message.createdAt).toISOString()}>{clock(message.createdAt)}</time>}
        </p>
      </div>

      <div className="flex items-center gap-2 text-[11px] text-neutral-500">
        {mine && status && <span>{statusText[status]}</span>}
        {mine && message.status === 'failed' && (
          <button type="button" onClick={onRetry} className="underline">
            ส่งอีกครั้ง
          </button>
        )}
        <button
          type="button"
          aria-label="ตัวเลือกข้อความ"
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu((v) => !v)}
          className="rounded p-1 opacity-60 hover:opacity-100 focus:opacity-100"
        >
          <MoreHorizontal size={14} aria-hidden="true" />
        </button>
      </div>

      {menu && (
        <>
          <button type="button" aria-label="ปิดเมนู" className="fixed inset-0 z-10 cursor-default" onClick={close} />
          <ul
            ref={menuRef}
            role="menu"
            className={`absolute z-20 min-w-36 rounded-md border border-neutral-200 bg-white py-1 text-sm text-neutral-900 shadow-lg ${
              menuUp ? 'bottom-full mb-1' : 'top-full'
            } ${mine ? 'right-0' : 'left-0'}`}
          >
            {confirmed && !deleted && (
              <li role="none">
                <button role="menuitem" type="button" className="w-full px-3 py-2 text-left" onClick={act(onReply)}>
                  ตอบกลับ
                </button>
              </li>
            )}
            {mine && canChange && confirmed && !deleted && (
              <>
                <li role="none">
                  <button role="menuitem" type="button" className="w-full px-3 py-2 text-left" onClick={act(onEdit)}>
                    แก้ไข
                  </button>
                </li>
                <li role="none">
                  <button role="menuitem" type="button" className="w-full px-3 py-2 text-left" onClick={act(onUnsend)}>
                    ยกเลิกส่ง
                  </button>
                </li>
              </>
            )}
            {!deleted && message.text !== null && (
              <li role="none">
                <button
                  role="menuitem"
                  type="button"
                  className="w-full px-3 py-2 text-left"
                  onClick={act(() => void copyText(message.text ?? ''))}
                >
                  คัดลอก
                </button>
              </li>
            )}
          </ul>
        </>
      )}
    </div>
  );
}
