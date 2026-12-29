import { foldAscii } from '@/shared/search';
import type { LocalMessage } from '../store';

/** A run of text: a found word (`hit`) or what lies between two. */
export interface Piece {
  text: string;
  hit: boolean;
}

export interface RowLine {
  kind: 'text' | 'file' | 'link';
  pieces: Piece[];
}

/** One for every call: a mark's edges and a snippet's cuts never split what the eye reads as one letter. */
const graphemes = new Intl.Segmenter('th', { granularity: 'grapheme' });

/** A first hit further in than `DEEP` is brought forward, with `LEAD` characters before it. */
const DEEP = 30;
const LEAD = 20;
/** Enough to fill a row's two lines on the widest column. */
const SNIPPET = 180;
/** A row's two lines hold far less on the narrowest screen: only a word this near the start counts as seen. */
const IN_VIEW = 60;

/** `text` cut at the found words (folded, as `searchWords` gives them). Joined, the pieces are the text. */
export function pieces(text: string, words: string[]): Piece[] {
  // Folding keeps the length, so what is found here is at the same place in `text`.
  const folded = foldAscii(text);
  const found: [start: number, end: number][] = [];
  for (const w of words) {
    for (let at = folded.indexOf(w); at >= 0; at = folded.indexOf(w, at + 1)) found.push([at, at + w.length]);
  }
  if (found.length === 0) return text ? [{ text, hit: false }] : [];

  // A hit takes the whole of any letter it touches (a Thai vowel or tone, a joined emoji).
  const segments = graphemes.segment(text);
  const wide = found
    .map(([start, end]) => {
      const last = segments.containing(end - 1)!;
      return [segments.containing(start)!.index, last.index + last.segment.length] as const;
    })
    .sort((a, b) => a[0] - b[0]);

  const merged: [start: number, end: number][] = [];
  for (const [start, end] of wide) {
    const prev = merged[merged.length - 1];
    if (prev && start <= prev[1]) prev[1] = Math.max(prev[1], end);
    else merged.push([start, end]);
  }

  const out: Piece[] = [];
  let at = 0;
  for (const [start, end] of merged) {
    if (start > at) out.push({ text: text.slice(at, start), hit: false });
    out.push({ text: text.slice(start, end), hit: true });
    at = end;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

/** The part of a message, name or title a row shows: on one line, from near the first of `words` in it. */
function snippet(text: string, words: string[]): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const folded = foldAscii(flat);
  const first = Math.min(...words.map((w) => folded.indexOf(w)).filter((at) => at >= 0));
  // Only the letters at the two cuts are looked at, so a long message costs no more than a short one.
  const segments = graphemes.segment(flat);
  const start = first > DEEP ? segments.containing(first - LEAD)!.index : 0;
  // A "letter" longer than a row (marks piled on one consonant) is not cut, or the word would go with it.
  const cut = segments.containing(start + SNIPPET);
  const end = cut && cut.index > first ? cut.index : flat.length;
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

/**
 * A result row's lines (search spec 3): the message's words when they hold any searched word, then a
 * line for each document name or the link's title that holds one the lines above do not show in view.
 */
export function rowLines(m: LocalMessage, words: string[]): RowLine[] {
  const lines: RowLine[] = [];
  let unshown = words;
  const holds = (s: string, among: string[]) => {
    const folded = foldAscii(s);
    return among.some((w) => folded.includes(w));
  };
  // Cut around the words that brought the line, so one already seen above cannot push them out of view.
  const add = (kind: RowLine['kind'], text: string) => {
    const line = snippet(text, unshown.filter((w) => holds(text, [w])));
    const folded = foldAscii(line.slice(0, IN_VIEW));
    unshown = unshown.filter((w) => !folded.includes(w));
    lines.push({ kind, pieces: pieces(line, words) });
  };

  if (m.text && holds(m.text, words)) add('text', m.text);
  // As `matches()`: a deleted account's file names are neither found nor shown.
  for (const a of m.filesGone ? [] : m.attachments) {
    if (a.kind === 'file' && a.name && holds(a.name, unshown)) add('file', a.name);
  }
  const title = m.linkPreview?.title;
  if (title && holds(title, unshown)) add('link', title);
  return lines;
}
