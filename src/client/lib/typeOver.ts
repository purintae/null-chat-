/**
 * Puts `text` over `[start, end)` of a field as if it were typed, so the browser's undo still works; by hand where
 * it has no such command. Either way an input event tells of it: React compares the field with what it last heard
 * of, so words that went in without one would hide the change that takes them out again.
 */
export function typeOver(el: HTMLInputElement | HTMLTextAreaElement, text: string, start: number, end: number): void {
  el.setSelectionRange(start, end);
  if (text === '' ? document.execCommand?.('delete') : document.execCommand?.('insertText', false, text)) return;
  el.setRangeText(text, start, end, 'end');
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
