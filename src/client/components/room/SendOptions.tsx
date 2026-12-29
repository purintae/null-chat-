import { BellOff, Clock, Ellipsis } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createLongPress, swallowReleaseClick } from '../../lib/messageActions';
import { AnchorMenu } from '../../ui/AnchorMenu';
import { FOCUS_RING } from '../../ui/Button';
import { useMenuState } from './useMenuState';

const MENU_LABEL = 'ตัวเลือกการส่ง';
/** There is one such menu; useMenuState tells menus apart by id. */
const MENU_ID = 'send';
const composerField = () => document.getElementById('composer');

/**
 * The composer's send button with its options (send options spec 1): a tap still sends; a held finger, a right
 * click or "…" asks how. "…" is seen only with the focus on it: a keyboard and a screen reader have no hold.
 */
export function SendOptions({
  enabled,
  tooSoon,
  hasFiles,
  onSilent,
  onSchedule,
  onMenu,
  children,
}: {
  /** The button can be pressed, and it sends (not saves an edit). No menu otherwise. */
  enabled: boolean;
  /** An edit is being saved, or is over just now (Composer): not enabled, and a press that begins now does nothing, however long it lasts. */
  tooSoon: boolean;
  /** Files are chosen: those can not wait for a time. */
  hasFiles: boolean;
  onSilent(): void;
  onSchedule(): void;
  /** The menu opened or closed. */
  onMenu(open: boolean): void;
  /** The send button. */
  children: ReactNode;
}): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [menu, dispatch] = useMenuState();
  const open = menu?.open === true && enabled;
  useEffect(() => {
    if (menu?.open && !enabled) dispatch({ type: 'close', id: MENU_ID });
  }, [menu, enabled]);

  useEffect(() => onMenu(open), [open]);

  /** The finger on the button. A press the browser takes over keeps it: Android's own context menu can come after that. */
  const finger = useRef<number | null>(null);
  /** The last press on the button began too soon. */
  const early = useRef(false);
  const [byFinger, setByFinger] = useState(false);
  function openMenu(anchor: HTMLElement, held = false) {
    setByFinger(held);
    dispatch({ type: 'open', id: MENU_ID, anchor });
  }
  function openHeld() {
    hold.end();
    // Android tells of a held finger twice: with its own context menu, and by the time that passed.
    if (latest.current.open || !latest.current.enabled || early.current || finger.current === null || !root.current) return;
    // Before the menu is there, as for a bubble: lifting the finger must neither send nor close it.
    swallowReleaseClick(window, finger.current);
    openMenu(root.current, true);
  }
  const latest = useRef({ open, enabled, openHeld });
  useLayoutEffect(() => {
    latest.current = { open, enabled, openHeld };
  });
  const [hold] = useState(() => createLongPress({ onFire: () => latest.current.openHeld() }));
  useEffect(() => () => hold.end(), [hold]);

  return (
    <>
      <div
        ref={root}
        className="relative flex shrink-0 select-none [-webkit-touch-callout:none]"
        onContextMenu={(e) => {
          if (!enabled) return;
          e.preventDefault();
          if (finger.current !== null) openHeld();
          else openMenu(e.currentTarget);
        }}
        // Android moves the focus to a button that is held, with no press to prevent: the phone's keyboard would go down.
        onFocus={(e) => {
          if (finger.current !== null && e.relatedTarget === composerField()) composerField()?.focus({ preventScroll: true });
        }}
        onPointerDown={(e) => {
          if (!e.isPrimary) return;
          finger.current = e.pointerType === 'mouse' ? null : e.pointerId;
          early.current = tooSoon;
          if (enabled && finger.current !== null) hold.down(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => hold.move(e.clientX, e.clientY)}
        onPointerUp={() => {
          hold.end();
          finger.current = null;
        }}
        onPointerCancel={hold.end}
        // Before the button hears of it: its click would send. A key's click (no `detail`) is no part of that press.
        onClickCapture={(e) => {
          if (!early.current || e.detail === 0) return;
          early.current = false;
          e.preventDefault();
        }}
      >
        {children}
        {enabled && <More ref={more} open={open} onOpen={(anchor) => openMenu(anchor)} />}
      </div>
      {/* Beside the button in the tree, not inside: a press on an item is no hold of the button. */}
      {menu && (
        <AnchorMenu
          anchor={menu.anchor}
          open={open}
          label={MENU_LABEL}
          side="top"
          keepFocus={byFinger}
          items={[
            { key: 'silent', label: 'ส่งแบบเงียบ', icon: BellOff, onSelect: onSilent },
            { key: 'later', label: 'ตั้งเวลาส่ง…', icon: Clock, onSelect: onSchedule, ...(hasFiles && { disabled: true, sub: 'ตั้งเวลาได้เฉพาะข้อความ' }) },
          ]}
          // To "…" when it opened the menu, unless it went with the words that were sent.
          finalFocus={() => (menu.anchor === more.current ? more.current : composerField())}
          onClose={() => dispatch({ type: 'close', id: MENU_ID })}
          onClosed={() => dispatch({ type: 'closed', id: MENU_ID })}
        />
      )}
    </>
  );
}

/** Above the button, on its own ground: under it are the messages, or the bar of a reply, whose ✕ stays free. */
function More({ ref, open, onOpen }: { ref: RefObject<HTMLButtonElement | null>; open: boolean; onOpen(anchor: HTMLElement): void }) {
  // It goes when nothing can be sent any more: the focus on it goes to the field, not to the page.
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el && document.activeElement === el) queueMicrotask(() => composerField()?.focus({ preventScroll: true }));
    };
  }, [ref]);
  return (
    <button
      ref={ref}
      type="button"
      aria-label={MENU_LABEL}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={(e) => onOpen(e.currentTarget)}
      className={`pointer-events-none absolute right-[40px] bottom-full mb-[4px] flex size-[32px] items-center justify-center rounded-full bg-chip text-ink opacity-0 focus-visible:opacity-100 ${FOCUS_RING}`}
    >
      <Ellipsis aria-hidden className="size-[20px]" />
    </button>
  );
}
