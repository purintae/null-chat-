import type { Attachment, AttachmentKind } from '@/shared/files';
import type { LocalAttachment, LocalMessage } from '../store';
import { short } from './room';
import { attachmentPhrase } from './roomPreview';

/** The widest a picture, video or album is drawn in a bubble, in px (Figma P2: 262). */
export const MEDIA_MAX_W = 262;
/** A box is never taller than this many widths (a tall photo is cropped, not stretched down the page). */
const MAX_RATIO = 1.5;
/** ...and never flatter than this many widths (a panorama). */
const MIN_RATIO = 0.5;
/** What a picture with no known size reserves: 4:3 landscape. */
const UNKNOWN_RATIO = 0.75;

/** The box a picture or video holds in the list before anything loads, so nothing moves when it does. */
export function bubbleBox(a: Pick<Attachment, 'width' | 'height'>, maxW: number): { w: number; h: number } {
  const ratio = a.width && a.height && a.width > 0 && a.height > 0 ? a.height / a.width : UNKNOWN_RATIO;
  const clamped = Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
  return { w: maxW, h: Math.round(maxW * clamped) };
}

/**
 * The grid of an album (Figma P3): two columns. `spans` is how many rows each shown cell takes, in order.
 * At most four cells show; the fourth carries "+N" for the rest.
 */
export function albumLayout(n: number): { cols: number; rows: number; spans: number[] } {
  if (n <= 0) return { cols: 0, rows: 0, spans: [] };
  if (n === 1) return { cols: 1, rows: 1, spans: [1] };
  if (n === 2) return { cols: 2, rows: 1, spans: [1, 1] };
  if (n === 3) return { cols: 2, rows: 2, spans: [2, 1, 1] };
  return { cols: 2, rows: 2, spans: [1, 1, 1, 1] };
}

/** An album's width / height (Figma P3: 262 x 175, 262 x 218, 262 x 262). */
export function albumAspect(n: number): number {
  if (n === 2) return 1.5;
  if (n === 3) return 1.2;
  return 1;
}

/** File sizes in decimal units (the 100 MB limit is 100,000,000 bytes): one decimal up to 100, whole above. */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = Math.max(0, bytes);
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  if (i === 0) return `${Math.round(v)} B`;
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/** m:ss, for a video's length. */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "PDF", "ZIP", "HEIC": the extension, else the mime's subtype, else "ไฟล์". */
export function fileTypeLabel(name: string | null, mime: string): string {
  const ext = name ? /\.([A-Za-z0-9]{1,6})$/.exec(name)?.[1] : undefined;
  if (ext) return ext.toUpperCase();
  const sub = /^(?:image|video|audio|text)\/([A-Za-z0-9]{1,6})$/.exec(mime)?.[1];
  return sub ? sub.toUpperCase() : 'ไฟล์';
}

/** One file as a bubble draws it: the server's, or the sender's own while it is still going up. */
export interface ViewAttachment {
  key: string;
  kind: AttachmentKind;
  mime: string;
  size: number;
  name: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  placeholder: string | null;
  /** The picture to show (a thumb, an object URL, or the full image when there is no thumb); null for none. */
  thumbUrl: string | null;
  /** The file itself; null while it is only local. */
  fullUrl: string | null;
  /** The server's id; null while it is only local. */
  id: string | null;
  /** Known to be deleted from the server: nothing to load or open. */
  gone?: true;
}

export const fileUrl = (id: string): string => `/api/files/${encodeURIComponent(id)}`;

const fromServer = (a: Attachment): ViewAttachment => ({
  key: a.id,
  kind: a.kind,
  mime: a.mime,
  size: a.size,
  name: a.name,
  width: a.width,
  height: a.height,
  durationMs: a.durationMs,
  placeholder: a.placeholder,
  thumbUrl: a.hasThumb ? `${fileUrl(a.id)}/thumb` : a.kind === 'image' ? fileUrl(a.id) : null,
  fullUrl: fileUrl(a.id),
  id: a.id,
});

const fromLocal = (a: LocalAttachment): ViewAttachment => ({
  key: a.localId,
  kind: a.kind,
  mime: a.mime,
  size: a.size,
  name: a.name,
  width: a.width,
  height: a.height,
  durationMs: a.durationMs,
  placeholder: a.placeholder,
  thumbUrl: a.previewUrl,
  fullUrl: null,
  id: null,
});

/** The files of a message: the server's copy once it has one, else the sender's local ones. */
export function viewAttachments(m: Pick<LocalMessage, 'attachments' | 'filesGone'> & { localAttachments?: LocalAttachment[] }): ViewAttachment[] {
  if (m.filesGone) return m.attachments.map((a) => ({ ...fromServer(a), thumbUrl: null, fullUrl: null, gone: true as const }));
  if (m.attachments.length > 0) return m.attachments.map(fromServer);
  return (m.localAttachments ?? []).map(fromLocal);
}

/** Pictures and videos draw as media; everything else (and a picture sent as a file) as a file row. */
export const isMedia = (a: Pick<ViewAttachment, 'kind'>): boolean => a.kind === 'image' || a.kind === 'video';

/** A reply's one-line quote of a message: its text, else what its files are ("รูป 3 รูป"). */
export function messageSnippet(m: Pick<LocalMessage, 'text' | 'attachments'> & { localAttachments?: LocalAttachment[] }, max?: number): string {
  const text = short(m.text, max);
  return text !== '' ? text : attachmentPhrase(viewAttachments(m));
}

/** A file the app would not attach (`Refusal` of files/outbox), told in one toast per reason. */
export interface Refused {
  name: string | null;
  size: number;
  reason: 'too_big' | 'empty';
}

/**
 * The toasts for files that were not attached: "ไฟล์ใหญ่เกิน 100 MB" naming the file and its size (Figma P1.2),
 * with a count when several. The empty-file wording is a draft.
 */
export function refusalToasts(refused: readonly Refused[]): { id: string; title: string; description: string }[] {
  const out: { id: string; title: string; description: string }[] = [];
  const name = (r: Refused) => r.name ?? 'ไฟล์';
  const big = refused.filter((r) => r.reason === 'too_big');
  if (big.length > 0) {
    const first = big[0]!;
    out.push({
      id: 'refused:too_big',
      title: 'ไฟล์ใหญ่เกิน 100 MB',
      description:
        big.length === 1 ? `${name(first)} (${formatBytes(first.size)}) ไม่ได้แนบไป` : `${name(first)} (${formatBytes(first.size)}) และอีก ${big.length - 1} ไฟล์ ไม่ได้แนบไป`,
    });
  }
  const empty = refused.filter((r) => r.reason === 'empty');
  if (empty.length > 0) {
    const first = empty[0]!;
    out.push({
      id: 'refused:empty',
      title: 'ไฟล์ว่างเปล่า',
      description: empty.length === 1 ? `${name(first)} ไม่ได้แนบไป` : `${name(first)} และอีก ${empty.length - 1} ไฟล์ ไม่ได้แนบไป`,
    });
  }
  return out;
}

/** GB with one decimal and no trailing ".0" ("8", "9.5", "8.3"); below 1 GB the usual size ("200 MB"). */
export function gbText(bytes: number): string {
  if (bytes < 1e9) return formatBytes(bytes);
  return `${(Math.round(bytes / 1e8) / 10).toString()} GB`;
}

/** The free quota the admin bar counts against (R2's free tier, Figma P10: "10 GB ที่ใช้ฟรี"). Not the app's own limit. */
export const FREE_QUOTA_BYTES = 10_000_000_000;

export type StorageLevel = 'ok' | 'warn' | 'full';

/** What the admin's storage card shows: the bar's fill and marks (0..1 of its scale) and how full it is. */
export function storageFigures(s: { usedBytes: number; warnBytes: number; blockBytes: number }): {
  scale: number;
  fill: number;
  warnAt: number;
  blockAt: number;
  level: StorageLevel;
  leftBytes: number;
} {
  // A limit set above the free quota (a test setting) stretches the bar so its marks stay on it.
  const scale = Math.max(FREE_QUOTA_BYTES, s.blockBytes);
  const at = (b: number) => Math.min(1, Math.max(0, b / scale));
  return {
    scale,
    fill: at(s.usedBytes),
    warnAt: at(s.warnBytes),
    blockAt: at(s.blockBytes),
    level: s.usedBytes >= s.blockBytes ? 'full' : s.usedBytes >= s.warnBytes ? 'warn' : 'ok',
    leftBytes: Math.max(0, s.blockBytes - s.usedBytes),
  };
}

/** "7.6 / 18.2 MB": what has gone up of the whole, the unit said once when both share it. */
export function progressText(sent: number, total: number): string {
  const a = formatBytes(sent);
  const b = formatBytes(total);
  const unit = b.slice(b.lastIndexOf(' ') + 1);
  return a.endsWith(` ${unit}`) ? `${a.slice(0, -unit.length - 1)} / ${b}` : `${a} / ${b}`;
}
