import { createMenuController, type MenuProps } from '@ui-sdk/react/menu';
import { useEffect, useRef, useState } from 'react';
import { isHoldRelease } from '../lib/messageActions';

/**
 * Opens and closes a UI SDK Menu that has no trigger of its own, against `anchor`: spread what this gives back on
 * the `Menu`. The finger that held the anchor and now lifts off it does not close the menu it opened.
 */
export function useAnchoredMenu({
  anchor,
  open,
  keepFocus = false,
  onClose,
}: {
  anchor: HTMLElement;
  open: boolean;
  /** The menu takes no focus: it stays where it is. */
  keepFocus?: boolean;
  /** Asked to close (Escape, a press outside, a choice). */
  onClose(): void;
}): Pick<MenuProps, 'controller' | 'onOpenChange'> {
  // Opened from code, as UI SDK's own triggers open it: from the keyboard (the anchor had a visible
  // focus: Enter, the ContextMenu key) on its first item, from a pointer on the menu itself.
  const [controller] = useState(() => createMenuController());
  const openedAt = useRef(0);
  useEffect(() => {
    if (!open) controller.close();
    else if (!controller.isOpen()) {
      openedAt.current = performance.now();
      void controller.open({ anchor, focus: keepFocus ? 'none' : anchor.matches(':focus-visible') ? 'first' : 'popup' });
    }
  }, [open, anchor, keepFocus, controller]);

  return {
    controller,
    onOpenChange: (next, details) => {
      if (next) return;
      // The finger that held the anchor lifting off it is not a press outside the menu.
      const e = details.event;
      const at = e && 'relatedTarget' in e && e.type.startsWith('focus') ? e.relatedTarget : e?.target;
      if (isHoldRelease({ reason: details.reason, onAnchor: at instanceof Node && anchor.contains(at), sinceOpenMs: performance.now() - openedAt.current })) {
        details.cancel();
        return;
      }
      onClose();
    },
  };
}
