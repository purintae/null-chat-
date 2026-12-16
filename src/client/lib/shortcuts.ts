/**
 * Keyboard shortcuts of the desktop layouts (desktop spec 7.3): Cmd+K on a Mac, Ctrl+K elsewhere,
 * opens the quick switcher (never the other one: Ctrl+K in a Mac text field deletes to the end of the
 * line, R24); Alt+Up and Alt+Down walk the chat list. Ctrl+Tab and Cmd/Ctrl+1-9 are the browser's
 * own tab keys and stay unbound, and nothing fires while an IME is composing.
 */
export type Shortcut = 'switcher' | 'prevRoom' | 'nextRoom';

export function shortcutOf(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing'>, mac: boolean): Shortcut | null {
  if (e.isComposing || e.shiftKey) return null;
  const command = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (command && !e.altKey && e.key.toLowerCase() === 'k') return 'switcher';
  if (e.altKey && !e.metaKey && !e.ctrlKey) {
    if (e.key === 'ArrowUp') return 'prevRoom';
    if (e.key === 'ArrowDown') return 'nextRoom';
  }
  return null;
}

/** Inputs that take no typed text: a key there is not the field's. */
const NOT_TEXT = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);

/**
 * Whether a key comes from a text field other than the room's composer (`#composer`): a search
 * field, a form's input, a textarea, an editable element. Alt+Up/Down stay the field's there (R26):
 * Option+Down moves the caret on a Mac, and whatever is typed would go with the page.
 */
export function inOtherTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement) || target.id === 'composer') return false;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) return !NOT_TEXT.has(target.type);
  return target.isContentEditable;
}

/** The room after (`1`) or before (`-1`) `current` in the list, null at either end. Without a current room: the first (down) or last (up). */
export function adjacentRoom(ids: string[], current: string | null, dir: 1 | -1): string | null {
  if (ids.length === 0) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at === -1) return (dir === 1 ? ids[0] : ids[ids.length - 1]) ?? null;
  return ids[at + dir] ?? null;
}
