/**
 * Lists typed as plain text: a line that starts with "-" or a number of up to three digits and a dot
 * (a year, "2569.", is none). A new line after an item starts with the next mark; nothing about the
 * list is stored, the message stays the text in the field.
 */

/** Indent, mark, the spaces after it, and the item's words. */
const LINE = /^([ \t]*)(-|\d{1,3}\.)( *)(.*)$/;

interface Item {
  indent: string;
  mark: string;
  gap: string;
  empty: boolean;
}

/** The line as an item; without a space after the mark the words must start with a letter ("-นม", not "-5" or "1.5"). */
function itemOf(line: string): Item | null {
  const m = LINE.exec(line);
  if (!m) return null;
  const [, indent = '', mark = '', gap = '', words = ''] = m;
  if (words !== '' && gap === '' && !/^\p{L}/u.test(words)) return null;
  return { indent, mark, gap, empty: words === '' };
}

function nextMark(mark: string): string {
  if (mark === '-') return mark;
  const digits = mark.slice(0, -1);
  return `${String(Number(digits) + 1).padStart(digits.length, '0')}.`;
}

/** An empty item with the mark a new line puts after the item before it: left there by one, not words of the message. */
function isLeftover(item: Item | null, before: string): boolean {
  if (!item?.empty) return false;
  const prev = itemOf(before.slice(before.lastIndexOf('\n') + 1));
  return prev !== null && !prev.empty && item.mark === nextMark(prev.mark);
}

/**
 * What a new line does in a list. `next` is what the item after it starts with; it goes over the `skip`
 * spaces that followed the caret. `clear` is the range of an empty item that goes, instead of a new line.
 */
export type ListBreak = { next: string; skip: number } | { clear: [start: number, end: number] };

/** For a new line typed over `[start, end)`; null when it is a plain one. */
export function listBreak(text: string, start: number, end: number): ListBreak | null {
  const lineStart = text.slice(0, start).lastIndexOf('\n') + 1;
  const item = itemOf(text.slice(lineStart, start));
  if (!item) return null;
  const skip = /^[ \t]*/.exec(text.slice(end))![0].length;
  if (!item.empty) return { next: `${item.indent}${nextMark(item.mark)}${item.gap}`, skip };
  const after = text[end + skip];
  if ((after !== undefined && after !== '\n') || lineStart === 0 || !isLeftover(item, text.slice(0, lineStart - 1))) return null;
  return { clear: [lineStart, end + skip] };
}

/** The text without an empty item at its end; everything else as typed. */
export function dropEmptyItem(text: string): string {
  const body = text.trimEnd();
  const cut = body.lastIndexOf('\n');
  if (cut === -1 || !isLeftover(itemOf(body.slice(cut + 1)), body.slice(0, cut))) return text;
  return body.slice(0, cut);
}
