import type { LinkPreview } from '@/shared/files';
import { findLinks } from '@/shared/links';

/** A run of a message's text: plain, or a link (`href` set, always http or https). */
export interface TextPart {
  text: string;
  href: string | null;
}

/** The text cut at its links (`findLinks`, the rule the server's preview uses too). Joined, the parts are the text. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const l of findLinks(text)) {
    if (l.start > at) parts.push({ text: text.slice(at, l.start), href: null });
    parts.push({ text: text.slice(l.start, l.end), href: l.href });
    at = l.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), href: null });
  return parts;
}

/** The URL's host without a leading `www.`; the raw string when it does not parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

/** The card's site line: `siteName`, else the host. */
export function siteLine(p: Pick<LinkPreview, 'siteName' | 'url'>): string {
  const name = p.siteName?.trim();
  return name ? name : hostOf(p.url);
}

/** What a screen reader hears for the card's link: the title, else the host. */
export function cardLabel(p: Pick<LinkPreview, 'title' | 'url'>): string {
  const title = p.title?.trim();
  return title ? title : hostOf(p.url);
}
