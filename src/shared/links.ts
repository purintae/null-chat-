/**
 * Which part of a message's text is a link. One rule for the server (link preview takes the first link) and
 * for the client (linkifying), so both agree on where a link starts and ends.
 */

const LINK_RE = /https?:\/\/[^\s<>"]+/gi;
const TRAILING = /[.,;:!?'"’”)\]}*]$/;
const count = (s: string, ch: string): number => s.split(ch).length - 1;

/** Drops sentence punctuation after a link, but keeps a `)` or `]` that closes one opened inside it. Linear. */
function trimLink(raw: string): string {
  const open = { ')': count(raw, '('), ']': count(raw, '[') };
  const close = { ')': count(raw, ')'), ']': count(raw, ']') };
  let end = raw.length;
  while (end > 0) {
    const last = raw[end - 1]!;
    if (!TRAILING.test(last)) break;
    if (last === ')' || last === ']') {
      if (open[last] >= close[last]) break;
      close[last]--;
    }
    end--;
  }
  return raw.slice(0, end);
}

/**
 * The host ends at the first non-ASCII character: Thai text that touches a link (`https://example.comครับ`)
 * is not part of it. Only the host: a path or query keeps Unicode (`…/wiki/กรุงเทพมหานคร`), so Thai right after
 * a path (`https://x.com/aนะ`) stays in the link; that one is ambiguous, and kept.
 */
function cutHost(raw: string): string {
  const host = raw.indexOf('//') + 2;
  const rest = raw.slice(host).search(/[/?#]/);
  const hostEnd = rest === -1 ? raw.length : host + rest;
  const foreign = raw.slice(host, hostEnd).search(/[^\x00-\x7f]/);
  return foreign === -1 ? raw : raw.slice(0, host + foreign);
}

/** A link in a text: `text.slice(start, end)` is what was typed, `href` the URL it normalises to. */
export interface FoundLink {
  start: number;
  end: number;
  href: string;
}

/** Every http(s) link in the text, in order. */
export function findLinks(text: string): FoundLink[] {
  const out: FoundLink[] = [];
  for (const m of text.matchAll(LINK_RE)) {
    const typed = trimLink(cutHost(m[0]));
    try {
      const u = new URL(typed);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '') {
        out.push({ start: m.index, end: m.index + typed.length, href: u.href });
      }
    } catch {
      // not a URL after all
    }
  }
  return out;
}

/** The first http(s) link in a message's text, normalised; null when there is none. */
export function firstUrl(text: string): string | null {
  return findLinks(text)[0]?.href ?? null;
}
