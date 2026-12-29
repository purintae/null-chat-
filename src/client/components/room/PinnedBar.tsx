import { Ellipsis, LoaderCircle, Pin } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createLongPress, swallowReleaseClick } from '../../lib/messageActions';
import { FOCUS_RING } from '../../ui/Button';
import { useShortScreen } from '../../ui/useShortScreen';
import { MessageMenu } from '../MessageMenu';
import { useMenuState } from './useMenuState';

const MENU_LABEL = 'ตัวเลือกหมุด';
const nothing = () => {};

/**
 * The room's pins, one at a time, under its header: one button that goes to the message, after which the
 * room shows the pin before it. Solid `surface`, not glass: it is the ground words are read on. The marks on
 * the left are the pins, the first one pinned at the top. One line on a short screen (F16).
 *
 * Its menu takes away the pin it shows: a finger held on it, a right click, or "…", which shows with a mouse
 * over the bar or the focus on it, as beside a bubble. It is the message menu with that one item.
 */
export function PinnedBar({
  id,
  index,
  count,
  text,
  by,
  busy,
  onGo,
  onMenu,
  onUnpin,
  onGoneFocused,
}: {
  /** The message it shows. */
  id: string;
  index: number;
  count: number;
  text: string;
  /** "Mint ปักไว้" */
  by: string;
  /** Looking for the message: it shows, and a press does nothing until that is over. */
  busy: boolean;
  onGo(viaKeyboard: boolean): void;
  /** Its menu came up. */
  onMenu(): void;
  /** Absent where a pin may not be taken away: there is no menu then. */
  onUnpin?(id: string): void;
  /** It left the page (no pins any more) while it had focus. */
  onGoneFocused(): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [menu, dispatch] = useMenuState();
  // Only for the pin it was opened on: another one on the bar, or no more leave to change them, closes it.
  const open = menu?.open === true && menu.id === id && onUnpin !== undefined;
  const openId = menu?.open ? menu.id : undefined;
  useEffect(() => {
    if (openId !== undefined && !open) dispatch({ type: 'close', id: openId });
  }, [openId, open]);
  function openMenu(anchor: HTMLElement) {
    if (!onUnpin) return;
    onMenu();
    dispatch({ type: 'open', id, anchor });
  }

  const latest = useRef({ onGoneFocused, openMenu, open });
  useLayoutEffect(() => {
    latest.current = { onGoneFocused, openMenu, open };
  });
  // The clean-up runs while the bar is still on the page and it, or its menu, holds the focus; the page is ready for it after.
  useLayoutEffect(() => {
    const el = root.current;
    return () => {
      if (latest.current.open || el?.contains(document.activeElement)) queueMicrotask(() => latest.current.onGoneFocused());
    };
  }, []);

  const finger = useRef(0);
  const [hold] = useState(() =>
    createLongPress({
      onFire: () => {
        // Before the menu is there, as for a bubble: lifting the finger must not close it, nor go to the message.
        swallowReleaseClick(window, finger.current);
        if (button.current) latest.current.openMenu(button.current);
      },
    }),
  );
  useEffect(() => () => hold.end(), [hold]);
  const short = useShortScreen();
  const place = count > 1 ? `${index + 1} จาก ${count}` : '';

  return (
    <div ref={root} className="group/pin relative">
      <button
        ref={button}
        type="button"
        data-pinned-bar
        aria-busy={busy || undefined}
        aria-label={['ข้อความที่ปักหมุด', place, text, by, 'ไปที่ข้อความ'].filter(Boolean).join(' ')}
        onClick={(e: MouseEvent<HTMLElement>) => onGo(e.currentTarget.matches(':focus-visible'))}
        onContextMenu={(e) => {
          if (!onUnpin) return;
          e.preventDefault();
          openMenu(e.currentTarget);
        }}
        onPointerDown={(e) => {
          if (!onUnpin || !e.isPrimary || e.pointerType === 'mouse') return;
          finger.current = e.pointerId;
          hold.down(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => hold.move(e.clientX, e.clientY)}
        onPointerUp={hold.end}
        onPointerCancel={hold.end}
        className={`flex w-full cursor-pointer items-center gap-[12px] rounded-[16px] bg-surface px-[14px] text-left select-none [-webkit-touch-callout:none] hover:bg-chip active:bg-chip ${onUnpin ? ROOM_FOR_MORE : ''} ${short ? 'min-h-[44px] py-[6px]' : 'min-h-[56px] py-[8px]'} ${FOCUS_RING}`}
      >
        {count > 1 ? (
          <span aria-hidden className="flex w-[3px] shrink-0 flex-col gap-[3px] self-stretch">
            {Array.from({ length: count }, (_, i) => (
              <span key={i} data-mark={i === index ? 'shown' : ''} className={`w-full flex-1 rounded-full ${i === index ? 'bg-ink' : 'bg-field-stroke'}`} />
            ))}
          </span>
        ) : (
          <Pin aria-hidden className="size-[18px] shrink-0 text-sub" />
        )}
        <span className="min-w-0 flex-1">
          {!short && <span className="block truncate text-caption text-sub">{place ? `${by} · ${place}` : by}</span>}
          <span className="block truncate text-secondary text-ink">{text}</span>
        </span>
        {short && place && !busy && <span className="shrink-0 text-caption text-sub">{`${index + 1}/${count}`}</span>}
        {busy && <LoaderCircle aria-hidden data-busy className="size-[18px] shrink-0 text-sub motion-safe:animate-spin" />}
      </button>
      {onUnpin && <More open={open} onOpen={openMenu} onGoneFocused={() => button.current?.focus({ preventScroll: true })} />}
      {menu && (
        <MessageMenu
          key={menu.id}
          label={MENU_LABEL}
          anchor={menu.anchor}
          open={open}
          // Under the bar's right end, where "…" is.
          mine
          canReply={false}
          canCopy={false}
          canEdit={false}
          canUnsend={false}
          onReply={nothing}
          onCopy={nothing}
          onEdit={nothing}
          onUnsend={nothing}
          pinned
          onPin={() => onUnpin?.(menu.id)}
          onClose={() => dispatch({ type: 'close', id: menu.id })}
          onClosed={() => dispatch({ type: 'closed', id: menu.id })}
        />
      )}
    </div>
  );
}

/** The words end before "…" while that shows. */
const ROOM_FOR_MORE =
  'pointer-fine:group-hover/pin:pr-[48px] group-has-[[data-pin-more]:focus-visible]/pin:pr-[48px] pointer-fine:group-has-[[data-pin-more][aria-expanded=true]]/pin:pr-[48px]';

/** "…" at the bar's right end. Not seen on a touch screen, but there for its screen reader, which has no hold. */
function More({ open, onOpen, onGoneFocused }: { open: boolean; onOpen(anchor: HTMLElement): void; onGoneFocused(): void }) {
  const button = useRef<HTMLButtonElement>(null);
  const gone = useRef(onGoneFocused);
  useLayoutEffect(() => {
    gone.current = onGoneFocused;
  });
  // It goes with the connection while the bar stays. When the bar goes too, its own clean-up has the last word.
  useLayoutEffect(() => {
    const el = button.current;
    return () => {
      if (el && document.activeElement === el) queueMicrotask(() => gone.current());
    };
  }, []);
  return (
    <button
      ref={button}
      type="button"
      data-pin-more
      aria-label={MENU_LABEL}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={(e) => onOpen(e.currentTarget)}
      className={`pointer-events-none absolute top-1/2 right-[8px] flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-sub opacity-0 hover:bg-chip focus-visible:opacity-100 pointer-fine:group-hover/pin:pointer-events-auto pointer-fine:group-hover/pin:opacity-100 pointer-fine:aria-expanded:opacity-100 ${FOCUS_RING}`}
    >
      <Ellipsis aria-hidden className="size-5" />
    </button>
  );
}
