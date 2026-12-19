export type AttachmentKind = 'image' | 'video' | 'file';

/** What a message carries for one file. The bytes live in R2; this is what a bubble needs. */
export interface Attachment {
  id: string;
  kind: AttachmentKind;
  mime: string;
  size: number;
  name: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** A tiny blurred picture (data URL), shown until the real one loads. */
  placeholder: string | null;
  hasThumb: boolean;
}

/**
 * What a message's first link says about itself (spec 7.6). `url` is that link. Any text may be null (a page
 * that says nothing still gets a card, with the hostname). The picture is a copy in R2, served by `/api/files/:id`.
 */
export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  image: { id: string; width: number | null; height: number | null } | null;
}

const ascii = (b: Uint8Array, at: number, s: string): boolean =>
  b.length >= at + s.length && Array.from(s).every((ch, i) => b[at + i] === ch.charCodeAt(0));

/** The media type the first bytes say, or null when they are not one we know. Never trusts a declared type. */
export function sniffMime(head: Uint8Array): string | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.length >= 8 && head[0] === 0x89 && ascii(head, 1, 'PNG') && head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a) {
    return 'image/png';
  }
  if (ascii(head, 0, 'GIF87a') || ascii(head, 0, 'GIF89a')) return 'image/gif';
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WEBP')) return 'image/webp';
  if (ascii(head, 4, 'ftyp') && head.length >= 12) {
    const brand = String.fromCharCode(head[8]!, head[9]!, head[10]!, head[11]!);
    if (brand === 'qt  ') return 'video/quicktime';
    if (brand === 'M4V ' || brand === 'M4VH' || brand === 'M4VP') return 'video/x-m4v';
    // Pictures in an MP4 box (HEIC, AVIF) are not video: they stay a plain download.
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif|avis)$/.test(brand)) return null;
    return 'video/mp4';
  }
  return null;
}

const INLINE_MIMES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'video/mp4',
  'video/x-m4v',
  'video/quicktime',
]);

/** Whether the browser may show this type in place. Anything else (SVG, HTML, unknown) is download only. */
export const isInlineMime = (m: string): boolean => INLINE_MIMES.has(m);

/** The kind a stored file gets: a row declared `file` stays `file`; otherwise the bytes decide. */
export function kindFor(declared: AttachmentKind, mime: string): AttachmentKind {
  if (declared === 'file') return 'file';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  return 'file';
}

/** What the viewer shows: a picture or video, and (R61) a file whose mime is a picture the browser shows inline. */
export const isViewable = (a: Pick<Attachment, 'kind' | 'mime'>): boolean => a.kind === 'image' || a.kind === 'video' || (a.kind === 'file' && isInlineMime(a.mime));
