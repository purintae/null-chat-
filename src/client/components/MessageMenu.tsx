import { createMenuController, Menu, MenuContent, MenuItem, MenuSeparator } from '@ui-sdk/react/menu';
import { Copy, Pencil, Reply, Undo2, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { SURFACE_CARD } from '@/components/liquid-glass/glass-popup';
import { isHoldRelease } from '../lib/messageActions';

interface Props {
  /** The bubble the menu belongs to: it opens against it and focus goes back to it. */
  anchor: HTMLElement;
  /** False once it is closing: the kit fades it out, then `onClosed` runs. */
  open: boolean;
  mine: boolean;
  /** Edit: my stored message with text, in an open room (`messageActions`). */
  canEdit: boolean;
  /** Unsend: my stored message in an open room. */
  canUnsend: boolean;
  /** Reply: a stored message in an open room. */
  canReply: boolean;
  /** Copy: the message has text. */
  canCopy: boolean;
  onReply(): void;
  onCopy(): void;
  onEdit(): void;
  onUnsend(): void;
  /** Asked to close (Escape, a press outside, a choice). */
  onClose(): void;
  /** Gone from the screen. */
  onClosed(): void;
}

/** One row (the kit's menu row: 44 px, a 16 px corner), the label leading and its icon trailing as in D8. */
export const MENU_ROW =
  'relative flex min-h-[44px] cursor-pointer items-center justify-between gap-[24px] rounded-[16px] px-[14px] py-[8px] text-body whitespace-nowrap outline-none select-none data-[highlighted]:bg-ink/10 data-[destructive]:text-danger focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink [&_svg]:size-[20px] [&_svg]:shrink-0';

/** The glass card both menus open in (px spacing only); each adds its own min width. */
export const MENU_CARD =
  'overflow-visible! rounded-[24px] p-[6px] text-ink! outline-none origin-(--transform-origin) transition-[opacity,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-100 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 motion-reduce:scale-100!';

/** The hairline between a menu's groups. */
export const MENU_SEPARATOR = 'mx-[14px] my-[4px] h-px shrink-0 bg-ink/15';

/**
 * A message's menu (spec 4.4 A, 7.2, D8): ตอบกลับ / คัดลอก / แก้ไข / a hairline / ยกเลิกส่ง in
 * `danger`. It opens against the bubble, below it, and flips above it when there is no room below;
 * it lives in the top layer, so neither the list's scroll box nor the floating bars can cut it.
 *
 * Its glass: GlassDropdownMenu, GlassMenu and the GlassPopup building blocks all grow their surface
 * out of a glass control (the GlassPopupAnchor's host), and a bubble is not glass (spec 11.1).
 * Spec 11.2 step 2, then: the kit's own surface for a menu with no control of its own, GlassMenu's
 * submenu card, which is UI SDK's menu content rendered as a GlassCard with SURFACE_CARD (the same
 * glass as every surface that opens over the page). Behaviour (focus, arrow keys, typeahead,
 * Escape, a press outside, flipping) is UI SDK's, as in every kit menu.
 */
export function MessageMenu(p: Props) {
  // Where focus goes once it has closed: the composer after reply or edit (it takes the focus
  // itself), the bubble after Escape or copy (and it is unsend's dialog's opener). A press outside
  // leaves focus where the press landed, as UI SDK does for every menu.
  const toComposer = useRef(false);
  const choose = (run: () => void, composer = false) => () => {
    toComposer.current = composer;
    run();
  };

  // Opened from code, as UI SDK's own triggers open it: from the keyboard (the bubble had a visible
  // focus: Enter, the ContextMenu key) on its first item, from a pointer on the menu itself.
  const [controller] = useState(() => createMenuController());
  const openedAt = useRef(0);
  const { open, anchor } = p;
  useEffect(() => {
    if (!open) controller.close();
    else if (!controller.isOpen()) {
      openedAt.current = performance.now();
      void controller.open({ anchor, focus: anchor.matches(':focus-visible') ? 'first' : 'popup' });
    }
  }, [open, anchor, controller]);

  return (
    <Menu
      controller={controller}
      onOpenChange={(next, details) => {
        if (next) return;
        // The finger that held the bubble lifting off it is not a press outside the menu.
        const e = details.event;
        const at = e && 'relatedTarget' in e && e.type.startsWith('focus') ? e.relatedTarget : e?.target;
        if (isHoldRelease({ reason: details.reason, onAnchor: at instanceof Node && anchor.contains(at), sinceOpenMs: performance.now() - openedAt.current })) {
          details.cancel();
          return;
        }
        p.onClose();
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) p.onClosed();
      }}
    >
      <MenuContent
        anchor={p.anchor}
        side="bottom"
        align={p.mine ? 'end' : 'start'}
        sideOffset={8}
        collisionPadding={12}
        finalFocus={() => (toComposer.current ? document.getElementById('composer') : p.anchor)}
        aria-label="ตัวเลือกข้อความ"
        data-glass-skip=""
        render={
          <GlassCard
            {...SURFACE_CARD}
            // GlassMenu's submenu card, word for word in its motion: it fades in where it lies and
            // out again, from the bubble's side; no scale with reduced motion (spec 13).
            className={`min-w-[232px] ${MENU_CARD}`}
          />
        }
      >
        <div className="flex flex-col">
          {p.canReply && <Item label="ตอบกลับ" icon={Reply} onSelect={choose(p.onReply, true)} />}
          {p.canCopy && <Item label="คัดลอก" icon={Copy} onSelect={choose(p.onCopy)} />}
          {p.canEdit && <Item label="แก้ไข" icon={Pencil} onSelect={choose(p.onEdit, true)} />}
          {p.canUnsend && (
            <>
              <MenuSeparator className={MENU_SEPARATOR} />
              <Item label="ยกเลิกส่ง" icon={Undo2} destructive onSelect={choose(p.onUnsend)} />
            </>
          )}
        </div>
      </MenuContent>
    </Menu>
  );
}

function Item({ label, icon: Icon, destructive = false, onSelect }: { label: string; icon: LucideIcon; destructive?: boolean; onSelect(): void }) {
  return (
    <MenuItem label={label} destructive={destructive} onSelect={onSelect} className={MENU_ROW}>
      <span>{label}</span>
      <Icon aria-hidden />
    </MenuItem>
  );
}
