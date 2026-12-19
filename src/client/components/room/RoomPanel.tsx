import { GlassScope } from '../../ui/GlassScope';
import { X } from 'lucide-react';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { RoomSummary } from '@/shared/protocol';
import { FriendProfile } from '../FriendProfile';
import { FOCUS_RING } from '../../ui/Button';

export const PANEL_HEADING = 'ข้อมูลแชท';

/** A 40 px round icon button on a 64 px desktop bar; `chip` under it while what it opens is open. */
export const PANEL_BUTTON = `flex size-[40px] shrink-0 cursor-pointer items-center justify-center rounded-full text-ink hover:bg-chip ${FOCUS_RING}`;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Layers over the floating panel that take an Esc before it (desktop spec 7.3: menu, then the
 * Cmd/Ctrl+K box, then the floating panel), and anything modal over the room (a dialog, a sheet, the
 * viewer). The panel itself is `role="dialog"` too, so it is left out by its `data-room-panel`.
 */
const OVER_PANEL = '[role="menu"], [data-quick-switcher], [role="dialog"]:not([data-room-panel]), [aria-modal="true"]:not([data-room-panel]), [role="alertdialog"]';

/**
 * What the panel shows for the room, by its kind (desktop spec 5.4, 9): a two-person room has the
 * friend's page without "แชท" (the room is open beside it). Group and channel rooms (v2) have
 * nothing yet; later content (a thread, media and files, pins) takes this one slot in place of it.
 */
function content(room: RoomSummary): ReactNode {
  switch (room.kind) {
    case 'direct':
      return room.peer ? <FriendProfile userId={room.peer.userId} inPanel /> : null;
    default:
      return null;
  }
}

/**
 * The room's right panel (desktop spec 5.4, Figma draft 2 image 3): 320 px of solid `bg`, a `line`
 * on its left, a 64 px header with "ข้อมูลแชท" and ×, then the room's content. `dock` (from
 * 1280 px) is a column beside the room and Esc leaves it be; `float` (800–1279 px) lies over the room
 * from its right edge with a soft shadow and no scrim, keeps Tab inside it, and Esc closes it from
 * anywhere in the window (the composer included, before its reply bar: spec 7.3's order), unless a
 * menu, the Cmd/Ctrl+K box or a dialog is over it, or an IME is composing. The heading takes focus
 * when the reader opens the panel (the room does that, as it alone knows it was opened).
 */
export function RoomPanel({ room, mode, onClose }: { room: RoomSummary; mode: 'dock' | 'float'; onClose(): void }) {
  const headingId = useId();
  const float = mode === 'float';
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  // On the window, in the capture phase: before the composer's own Esc (its reply bar) and wherever
  // the focus is, also once a docked panel has floated with the window made narrower.
  useEffect(() => {
    if (!float) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || document.querySelector(OVER_PANEL)) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [float]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!float || event.nativeEvent.isComposing || event.key !== 'Tab') return;
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (stops.length === 0) return;
    const first = stops[0];
    const last = stops[stops.length - 1];
    const at = document.activeElement;
    // The heading (focused on opening) comes before the first stop.
    if (event.shiftKey && (at === first || at === event.currentTarget.querySelector('h2'))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && at === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <aside
      data-room-panel={mode}
      aria-labelledby={headingId}
      {...(float ? { role: 'dialog', 'aria-modal': true } : {})}
      onKeyDown={onKeyDown}
      className={`flex h-full w-[320px] shrink-0 flex-col border-l border-line bg-bg ${
        float ? 'absolute inset-y-0 right-0 z-30 shadow-[-8px_0_24px_rgb(0_0_0/0.12)]' : 'relative'
      }`}
    >
      <header className="flex h-[64px] shrink-0 items-center gap-[8px] border-b border-line pr-[12px] pl-[20px]">
        <h2 id={headingId} tabIndex={-1} className="min-w-0 flex-1 truncate text-[17px] leading-[24px] font-semibold text-ink outline-none">
          {PANEL_HEADING}
        </h2>
        <button type="button" aria-label="ปิดข้อมูลแชท" onClick={onClose} className={PANEL_BUTTON}>
          <X aria-hidden className="size-[20px]" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-[16px] pb-[24px]">
        <GlassScope active={float}>{content(room)}</GlassScope>
      </div>
    </aside>
  );
}
