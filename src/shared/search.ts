import { SEARCH_MAX, SEARCH_MIN } from './limits';

/** Folds A-Z only, as SQLite's `lower()` does, so both sides match alike. The length never changes. */
export function foldAscii(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** The distinct folded words of a query; null when it is too short or too long to search. */
export function searchWords(q: string): string[] | null {
  const trimmed = q.trim();
  if (trimmed.length < SEARCH_MIN || trimmed.length > SEARCH_MAX) return null;
  return [...new Set(foldAscii(trimmed).split(/\s+/))];
}

export interface Searchable {
  text: string | null;
  attachments: { kind: string; name: string | null }[];
  linkPreview: { title: string | null } | null;
  /** The sender's account is gone, so its file names are not shown (and not found). */
  filesGone?: true;
}

/** Whether every word is somewhere in the text, a document's name or the link's title. The room's SQL does the same. */
export function matches(m: Searchable, words: string[]): boolean {
  const names = m.filesGone ? [] : m.attachments.filter((a) => a.kind === 'file').map((a) => a.name);
  const fields = [m.text, m.linkPreview?.title, ...names].map((s) => foldAscii(s ?? ''));
  return words.every((w) => fields.some((f) => f.includes(w)));
}
