/**
 * Keyboard shortcuts of the desktop layouts (desktop spec 7.3): Cmd/Ctrl+K opens the quick switcher,
 * Alt+Up and Alt+Down walk the chat list. Ctrl+Tab and Cmd/Ctrl+1-9 are the browser's own tab keys
 * and stay unbound, and nothing fires while an IME is composing.
 */
export type Shortcut = 'switcher' | 'prevRoom' | 'nextRoom';

export function shortcutOf(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing'>): Shortcut | null {
  if (e.isComposing || e.shiftKey) return null;
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') return 'switcher';
  if (e.altKey && !e.metaKey && !e.ctrlKey) {
    if (e.key === 'ArrowUp') return 'prevRoom';
    if (e.key === 'ArrowDown') return 'nextRoom';
  }
  return null;
}

/** The room after (`1`) or before (`-1`) `current` in the list, null at either end. Without a current room: the first (down) or last (up). */
export function adjacentRoom(ids: string[], current: string | null, dir: 1 | -1): string | null {
  if (ids.length === 0) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at === -1) return (dir === 1 ? ids[0] : ids[ids.length - 1]) ?? null;
  return ids[at + dir] ?? null;
}
