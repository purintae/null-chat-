import { useCallback, useEffect, useState } from 'react';
import { safeStorage } from '../../lib/storage';
import type { Layout } from '../../ui/layout';

/** Whether the docked panel is open on this device: '1' or '0' (desktop spec 5.4). */
export const PANEL_KEY = 'nullchat:roomPanel';

function kept(): boolean {
  try {
    return safeStorage('local').getItem(PANEL_KEY) === '1';
  } catch {
    return false;
  }
}

function keep(open: boolean): void {
  try {
    safeStorage('local').setItem(PANEL_KEY, open ? '1' : '0');
  } catch {
    // full or blocked: the panel is remembered for this visit only
  }
}

/**
 * Whether the room's right panel is open (desktop spec 5.4). From 1280 px (`dock`) it is a column
 * beside the room: it stays open from room to room and the device remembers it, so the kept value
 * is read and written only there (first time: closed). Below (`wide`) it floats over the room:
 * another room closes it and nothing is kept, so it never covers a room on its own. Crossing 1280 px
 * keeps what is on screen (a floating panel docks, a docked one floats).
 */
export function usePanel(layout: Layout, roomId: string): { open: boolean; toggle(): void; close(): void } {
  const [open, setOpen] = useState(() => layout === 'dock' && kept());
  const [shownFor, setShownFor] = useState(roomId);
  if (shownFor !== roomId) {
    setShownFor(roomId);
    if (layout !== 'dock') setOpen(false);
  }

  // Docked, the device keeps what is on screen, including a floating panel that has just docked.
  useEffect(() => {
    if (layout === 'dock') keep(open);
  }, [layout, open]);

  const toggle = useCallback(() => setOpen((o) => !o), []);
  const close = useCallback(() => setOpen(false), []);
  return { open, toggle, close };
}
