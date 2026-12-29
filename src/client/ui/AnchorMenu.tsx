import { createMenuController, Menu, MenuContent, MenuItem, MenuSeparator } from '@ui-sdk/react/menu';
import type { LucideIcon } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { SURFACE_CARD } from '@/components/liquid-glass/glass-popup';
import { isHoldRelease } from '../lib/messageActions';
import { MENU_ROW, MENU_SEPARATOR, MENU_SURFACE } from './menu';

export interface AnchorItem {
  key: string;
  label: string;
  icon: LucideIcon;
  /** A second line, e.g. why it is off. */
  sub?: string;
  /** Under a hairline, in `danger`. */
  danger?: boolean;
  /** Still read out, but it does nothing. */
  disabled?: boolean;
  onSelect(): void;
}

/**
 * A short menu opened from code against any element, on the same glass and with the same motion as the message
 * menu (MessageMenu says why that glass), its right edge at the anchor's. Behaviour is UI SDK's.
 */
export function AnchorMenu({
  anchor,
  open,
  label,
  side,
  items,
  container,
  keepFocus = false,
  finalFocus,
  onClose,
  onClosed,
}: {
  anchor: HTMLElement;
  /** False once it is closing: it fades out, then `onClosed` runs. */
  open: boolean;
  /** What a screen reader calls it. */
  label: string;
  /** The side it opens on while there is room. */
  side: 'top' | 'bottom';
  items: AnchorItem[];
  /** Where it goes in the page: inside a sheet, which makes the rest of the page inert. */
  container?: HTMLElement;
  /** Opened by a finger: focus stays where it is, as the phone's keyboard goes down when its field loses it. */
  keepFocus?: boolean;
  /** Where focus goes when it closes with the focus in it (default: the anchor). */
  finalFocus?(): HTMLElement | null;
  onClose(): void;
  onClosed(): void;
}): ReactNode {
  const [controller] = useState(() => createMenuController());
  const openedAt = useRef(0);
  useEffect(() => {
    if (!open) controller.close();
    else if (!controller.isOpen()) {
      openedAt.current = performance.now();
      // From the keyboard on its first item, from a pointer on the menu itself.
      void controller.open({ anchor, focus: keepFocus ? 'none' : anchor.matches(':focus-visible') ? 'first' : 'popup' });
    }
  }, [open, anchor, keepFocus, controller]);

  return (
    <Menu
      controller={controller}
      onOpenChange={(next, details) => {
        if (next) return;
        // The finger that held the anchor lifting off it is not a press outside the menu.
        const e = details.event;
        const at = e && 'relatedTarget' in e && e.type.startsWith('focus') ? e.relatedTarget : e?.target;
        if (isHoldRelease({ reason: details.reason, onAnchor: at instanceof Node && anchor.contains(at), sinceOpenMs: performance.now() - openedAt.current })) {
          details.cancel();
          return;
        }
        onClose();
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) onClosed();
      }}
    >
      <MenuContent
        anchor={anchor}
        side={side}
        align="end"
        sideOffset={8}
        collisionPadding={12}
        container={container}
        finalFocus={() => finalFocus?.() ?? anchor}
        aria-label={label}
        data-glass-skip=""
        // A press on an item takes no focus from the field either.
        onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined}
        render={<GlassCard {...SURFACE_CARD} className={`min-w-[232px] ${MENU_SURFACE}`} />}
      >
        <div className="flex flex-col">
          {items.map(({ key, label: words, icon: Icon, sub, danger = false, disabled = false, onSelect }, i) => (
            <Fragment key={key}>
              {danger && i > 0 && <MenuSeparator className={MENU_SEPARATOR} />}
              <MenuItem
                label={words}
                destructive={danger}
                disabled={disabled}
                onSelect={onSelect}
                className={`${MENU_ROW} data-[disabled]:cursor-not-allowed data-[disabled]:text-sub`}
              >
                <span className="flex flex-col">
                  <span>{words}</span>
                  {sub && <span className="text-caption text-sub">{sub}</span>}
                </span>
                <Icon aria-hidden />
              </MenuItem>
            </Fragment>
          ))}
        </div>
      </MenuContent>
    </Menu>
  );
}
