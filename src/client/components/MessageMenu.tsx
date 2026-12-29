import { QUICK_REACTIONS } from '../lib/reactions';
import type { LocalMessage } from '../store';
import { canReact, useReactions } from './reactions/ReactionContext';
import { createMenuController, Menu, MenuContent, MenuItem, MenuSeparator } from '@ui-sdk/react/menu';
import { Forward, Copy, Pencil, Pin, PinOff, Plus, Reply, Undo2, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { SURFACE_CARD } from '@/components/liquid-glass/glass-popup';
import { isHoldRelease } from '../lib/messageActions';
import { MENU_ROW, MENU_SEPARATOR, MENU_SURFACE } from '../ui/menu';

// The full grid cell is tappable. Paint every state on the square inside it so
// neither the seven-column layout nor iOS Dynamic Type stretches the circle.
const QUICK_TARGET = 'group/quick flex min-h-[44px] min-w-0 cursor-pointer items-center justify-center outline-none';
const QUICK_CIRCLE = 'pointer-events-none grid aspect-square w-full max-w-[40px] place-items-center rounded-full leading-none group-focus-visible/quick:ring-2 group-focus-visible/quick:ring-ink';

interface Props {
  message?: LocalMessage;
  /** What a screen reader calls it. */
  label?: string;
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
  onForward?(): void;
  onCopy(): void;
  /** Pins it for both people, or takes the pin away (`pinned`); absent where neither may be done. */
  onPin?(): void;
  pinned?: boolean;
  onEdit(): void;
  onUnsend(): void;
  /** Asked to close (Escape, a press outside, a choice). */
  onClose(): void;
  /** Gone from the screen. */
  onClosed(): void;
}

/**
 * A message's menu (spec 4.4 A, 7.2, D8): ตอบกลับ / ส่งต่อ / คัดลอก / ปักหมุด / แก้ไข / a hairline /
 * ยกเลิกส่ง in `danger`. It opens against the bubble, below it, and flips above it when there is no room below;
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
  const c = useReactions();
  const message = p.message;
  const quick = !!message && canReact(c, message);
  const quickOnly = quick && p.anchor.hasAttribute('data-quick-reactions');
  const nextPanel = useRef<{filter: string | null; picker: boolean} | null>(null);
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
        if (!isOpen) {
          if (nextPanel.current && c && message && quick) {
            c.open({ id: message.id, anchor: p.anchor, ...nextPanel.current, hover: false });
          }
          p.onClosed();
        }
      }}
    >
      <MenuContent
        anchor={p.anchor}
        side="bottom"
        align={p.mine ? 'end' : 'start'}
        sideOffset={8}
        collisionPadding={12}
        finalFocus={() => (toComposer.current ? document.getElementById('composer') : p.anchor)}
        aria-label={p.label ?? 'ตัวเลือกข้อความ'}
        data-glass-skip=""
        render={
          <GlassCard
            {...SURFACE_CARD}
            // GlassMenu's submenu card, word for word in its motion: it fades in where it lies and
            // out again, from the bubble's side; no scale with reduced motion (spec 13).
            className={`${quick ? "w-[min(322px,calc(100vw-24px))]" : "min-w-[232px]"} ${MENU_SURFACE}`}
          />
        }
      >
        {quick && c && message && (
          <div className="grid w-full grid-cols-7" role="group" aria-label="รีแอคชันด่วน">
            {QUICK_REACTIONS.map(emoji => {
              const selected = message.reactions?.items.some(r => r.userId === c.me && r.emoji === emoji);
              return (
                <MenuItem key={emoji} label={emoji} aria-label={emoji} aria-description={selected ? 'เลือกแล้ว ดูรายละเอียด' : undefined}
                  onSelect={choose(() => {
                    if (selected) nextPanel.current = {filter: emoji, picker: false};
                    else c.select(message, emoji);
                  })}
                  className={QUICK_TARGET}>
                  <span aria-hidden className={`${QUICK_CIRCLE} text-[23px] group-data-[highlighted]/quick:bg-chip ${selected ? 'bg-chip ring-1 ring-inset ring-ink' : ''}`}>
                    {emoji}
                  </span>
                </MenuItem>
              );
            })}
            <MenuItem label="เลือกอีโมจิ" aria-label="เลือกอีโมจิ" onSelect={choose(() => { nextPanel.current = {filter: null, picker: true}; })}
              className={QUICK_TARGET}>
              <span aria-hidden className={`${QUICK_CIRCLE} bg-chip group-data-[highlighted]/quick:bg-ink/15`}>
                <Plus size={20} />
              </span>
            </MenuItem>
          </div>
        )}
        {quick && !quickOnly && <MenuSeparator className={MENU_SEPARATOR} />}
        {!quickOnly && <div className="flex flex-col">
          {p.canReply && <Item label="ตอบกลับ" icon={Reply} onSelect={choose(p.onReply, true)} />}
          {p.onForward && <Item label="ส่งต่อ" icon={Forward} onSelect={choose(p.onForward)} />}
          {p.canCopy && <Item label="คัดลอก" icon={Copy} onSelect={choose(p.onCopy)} />}
          {p.onPin && <Item label={p.pinned ? 'เอาหมุดออก' : 'ปักหมุด'} icon={p.pinned ? PinOff : Pin} onSelect={choose(p.onPin)} />}
          {p.canEdit && <Item label="แก้ไข" icon={Pencil} onSelect={choose(p.onEdit, true)} />}
          {p.canUnsend && (
            <>
              <MenuSeparator className={MENU_SEPARATOR} />
              <Item label="ยกเลิกส่ง" icon={Undo2} destructive onSelect={choose(p.onUnsend)} />
            </>
          )}
        </div>}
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
