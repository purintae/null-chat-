import { CircleAlert, File as FileIcon, FileArchive, FileAudio, FileImage, FileText, FileVideo, FileX, ImageOff, Loader, Play, RefreshCw, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { OutboxStatus } from '../files/outbox';
import { albumAspect, albumLayout, bubbleBox, fileTypeLabel, formatBytes, formatDuration, isMedia, MEDIA_MAX_W, progressText, type ViewAttachment } from '../lib/media';
import { currentPlatform } from '../lib/platform';
import { useThumbSrc } from '../local/thumbs';
import { isInlineMime } from '@/shared/files';
import { fetchAsFile } from '../lib/saveMedia';
import { FOCUS_RING } from '../ui/Button';
import { MarkedName } from '../ui/Marked';
import { toast } from '../ui/toast';

/** Opens a picture or video full screen (the viewer route, over the room). */
export type OpenMedia = (messageId: string, attachmentId: string) => void;

/** The sheet laid over a picture: dark in both themes, at the opacities of Figma (time and length 65%). */
const PILL = 'rounded-full bg-media-bg/65 px-[8px] py-[2px] text-meta whitespace-nowrap text-media-ink';

/** A ring on the inside of a tile or row, in a colour that shows on a picture (the bubble clips an outside ring). */
const TILE_FOCUS = 'outline-none';
const ROW_FOCUS = 'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current';

const cancellable = (u: OutboxStatus | undefined): boolean => u?.kind === 'preparing' || u?.kind === 'uploading';

// ---- loading a picture: placeholder first, then the thumb fades in; a 404 says the file is gone ----

type Load = 'loading' | 'loaded' | 'gone' | 'error';

/** Whether the server says this file no longer exists. A network failure is not "gone". */
async function isGone(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { headers: { range: 'bytes=0-0' }, credentials: 'same-origin' });
    void res.body?.cancel();
    return res.status === 404;
  } catch {
    return false;
  }
}

function useLoad(url: string | null) {
  const [state, setState] = useState<Load>('loading');
  const [attempt, setAttempt] = useState(0);
  const [seen, setSeen] = useState(url);
  if (seen !== url) {
    setSeen(url);
    setState('loading');
  }
  return {
    state,
    attempt,
    onLoad: () => setState('loaded'),
    onError: () => {
      if (url) void isGone(url).then((gone) => setState(gone ? 'gone' : 'error'));
    },
    retry: () => {
      setState('loading');
      setAttempt((n) => n + 1);
    },
  };
}

/**
 * One picture or video in its box: the blurred placeholder, the thumb fading in over it (not under reduced motion).
 * The thumb is the one kept on this device when there is one (spec 7.3), else the network's, kept once it loads.
 */
function MediaTile({ a, roomId, tabStop, openable, onOpen, more }: { a: ViewAttachment; roomId: string | null; tabStop: boolean; openable: boolean; onOpen(): void; more?: number }) {
  const thumb = useThumbSrc(a.id, roomId, a.thumbUrl);
  const load = useLoad(thumb.src);
  const video = a.kind === 'video';
  const gone = a.gone === true || load.state === 'gone';
  const failed = load.state === 'error';
  const label = more ? `ดูอีก ${more} รายการ` : video ? 'เปิดวิดีโอ' : 'เปิดรูป';
  return (
    <button
      type="button"
      data-attachment-id={a.id ?? undefined}
      tabIndex={tabStop ? 0 : -1}
      aria-label={gone ? 'ไฟล์นี้ถูกลบแล้ว' : failed ? 'โหลดไม่ได้ แตะเพื่อลองใหม่' : label}
      disabled={gone || (!failed && !openable)}
      onClick={failed ? load.retry : onOpen}
      className={`group/tile relative block size-full cursor-pointer overflow-hidden disabled:cursor-default ${video && !a.thumbUrl ? 'bg-media-bg' : 'bg-chip'} ${TILE_FOCUS}`}
    >
      {a.placeholder && <img aria-hidden alt="" src={a.placeholder} draggable={false} className="absolute inset-0 size-full scale-110 object-cover blur-[10px]" />}
      {thumb.src && !gone && (
        <img
          key={load.attempt}
          alt=""
          src={thumb.src}
          draggable={false}
          decoding="async"
          onLoad={() => {
            load.onLoad();
            thumb.onLoad();
          }}
          onError={() => {
            if (!thumb.onError()) load.onError();
          }}
          className={`absolute inset-0 size-full object-cover transition-opacity duration-200 ease-out motion-reduce:transition-none ${load.state === 'loaded' ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
      {gone && (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-[8px] bg-media-bg/60 px-[12px] text-center text-secondary text-media-ink">
          <ImageOff aria-hidden className="size-[28px]" />
          ไฟล์นี้ถูกลบแล้ว
        </span>
      )}
      {failed && (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-[8px] bg-media-bg/60 px-[12px] text-center text-secondary text-media-ink">
          <RefreshCw aria-hidden className="size-[24px]" />
          โหลดไม่ได้ แตะเพื่อลองใหม่
        </span>
      )}
      {video && !gone && !failed && (
        <>
          <span aria-hidden className="absolute top-1/2 left-1/2 flex size-[52px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-media-bg/55 text-media-ink">
            <Play className="size-[24px] fill-current" />
          </span>
          {a.durationMs !== null && (
            <span className={`absolute bottom-[8px] left-[8px] ${PILL}`}>
              <span className="sr-only">ความยาว </span>
              {formatDuration(a.durationMs)}
            </span>
          )}
        </>
      )}
      {/* The focus ring, inside the tile: light with a dark edge, so it shows on any picture. */}
      <span aria-hidden className="pointer-events-none absolute inset-0 hidden border-[3px] border-media-ink [box-shadow:inset_0_0_0_2px_var(--color-media-bg)] group-focus-visible/tile:block" />
      {more !== undefined && more > 0 && (
        <span aria-hidden className="absolute inset-0 flex items-center justify-center bg-media-bg/55 text-title-lg font-bold text-media-ink">
          +{more}
        </span>
      )}
    </button>
  );
}

// ---- upload state: the ring on media, the bar on a file ----

/** Figma P6: 48 px across with a 3 px stroke, so the centre line is 22.5 in the 56 box. */
const RING_R = 22.5;
const RING_LEN = 2 * Math.PI * RING_R;

/** A ring (progress) with ✕ in it while the upload can still be cancelled (R40: not once it is sending). */
function UploadRing({ upload, onCancel }: { upload: OutboxStatus; onCancel(): void }) {
  const pct = upload.kind === 'uploading' ? upload.pct : upload.kind === 'sending' ? 100 : 0;
  const spin = upload.kind === 'preparing';
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-media-bg/30">
      <div className="relative flex size-[56px] items-center justify-center rounded-full bg-media-bg/55 text-media-ink">
        {/* The progress and the ✕ are siblings: a progressbar's children are hidden from VoiceOver. */}
        <svg
          role="progressbar"
          aria-label={spin ? 'กำลังเตรียมไฟล์' : 'กำลังอัป'}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={upload.kind === 'uploading' ? pct : undefined}
          viewBox="0 0 56 56"
          className={`absolute inset-0 size-full -rotate-90 ${spin ? 'motion-safe:animate-spin' : ''}`}
        >
          <circle cx="28" cy="28" r={RING_R} fill="none" strokeWidth="3" className="stroke-media-ink/30" />
          <circle
            cx="28"
            cy="28"
            r={RING_R}
            fill="none"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray={RING_LEN}
            strokeDashoffset={RING_LEN * (1 - (spin ? 25 : pct) / 100)}
            className="stroke-media-ink"
          />
        </svg>
        {cancellable(upload) ? (
          <button type="button" aria-label="ยกเลิกการส่งไฟล์" onClick={onCancel} className={`relative flex size-[40px] cursor-pointer items-center justify-center rounded-full ${FOCUS_RING}`}>
            <X aria-hidden className="size-[20px]" />
          </button>
        ) : (
          <Loader aria-hidden className="relative size-[20px] motion-safe:animate-spin" />
        )}
      </div>
    </div>
  );
}

/** The line under my bubble while its files go: the progress, or what went wrong and what to do (Figma P6, P10.2). */
export function UploadLine({ upload, onRetry, onRemove }: { upload: OutboxStatus; onRetry(): void; onRemove(): void }) {
  if (upload.kind === 'failed') {
    // A failed message is never stuck: whatever the reason, "ลบ" drops it (R40: only `sending` has no way out).
    const remove = (
      <button type="button" onClick={onRemove} className={`flex min-h-[32px] cursor-pointer items-center gap-[4px] rounded-full pl-[8px] text-meta text-sub ${FOCUS_RING}`}>
        <X aria-hidden className="size-[14px] shrink-0" />
        ลบ
      </button>
    );
    if (upload.retryable) {
      return (
        <div className="flex items-center gap-[8px]">
          <button type="button" onClick={onRetry} className={`flex min-h-[32px] cursor-pointer items-center gap-[6px] rounded-full text-meta text-danger ${FOCUS_RING}`}>
            <RefreshCw aria-hidden className="size-[14px] shrink-0" />
            {upload.reason === 'send_failed' ? 'ส่งไม่สำเร็จ · แตะเพื่อส่งอีกครั้ง' : 'อัปโหลดไม่สำเร็จ · แตะเพื่อลองใหม่'}
          </button>
          {remove}
        </div>
      );
    }
    return (
      <div className="flex items-center gap-[8px]">
        <p role="status" className="flex min-h-[32px] items-center gap-[6px] text-meta text-danger">
          <CircleAlert aria-hidden className="size-[14px] shrink-0" />
          {upload.reason === 'storage_full' ? 'ส่งไม่ได้ · พื้นที่เก็บไฟล์ของแอปเต็ม' : upload.reason === 'too_big' ? 'ส่งไม่ได้ · ไฟล์ใหญ่เกิน 100 MB' : 'ส่งไม่ได้'}
        </p>
        {remove}
      </div>
    );
  }
  const text = upload.kind === 'preparing' ? 'กำลังเตรียมไฟล์' : upload.kind === 'uploading' ? `กำลังอัป ${upload.pct}%` : 'กำลังส่ง';
  return <p className="mt-[4px] text-meta text-sub">{text}</p>;
}

// ---- the media block: one picture or video, or an album ----

function MediaBlock(p: {
  roomId: string | null;
  messageId: string;
  media: ViewAttachment[];
  tabStop: boolean;
  overlayTime: ReactNode;
  upload: OutboxStatus | undefined;
  onOpenMedia: OpenMedia;
  onCancel(): void;
}) {
  const { media, upload } = p;
  const uploading = upload !== undefined && upload.kind !== 'failed';
  const open = (a: ViewAttachment) => () => {
    if (a.id) p.onOpenMedia(p.messageId, a.id);
  };
  const overlay = (
    <>
      {p.overlayTime && <span className="absolute right-[8px] bottom-[8px]">{p.overlayTime}</span>}
      {uploading && <UploadRing upload={upload} onCancel={p.onCancel} />}
    </>
  );

  if (media.length === 1) {
    const a = media[0]!;
    const box = bubbleBox(a, MEDIA_MAX_W);
    return (
      // The final box is held from the first paint (width and ratio), so nothing moves when the picture arrives.
      <div className="relative max-w-full" style={{ width: box.w, aspectRatio: `${box.w} / ${box.h}` }}>
        <MediaTile a={a} roomId={p.roomId} tabStop={p.tabStop} openable={a.id !== null && !uploading} onOpen={open(a)} />
        {overlay}
      </div>
    );
  }

  const layout = albumLayout(media.length);
  const shown = media.slice(0, layout.spans.length);
  const rest = media.length - shown.length;
  return (
    <div className="relative max-w-full" style={{ width: MEDIA_MAX_W, aspectRatio: albumAspect(media.length) }}>
      <div className="absolute inset-0 grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${layout.cols}, 1fr)`, gridTemplateRows: `repeat(${layout.rows}, 1fr)` }}>
        {shown.map((a, i) => (
          <div key={a.key} className="relative min-h-0 min-w-0" style={{ gridRow: `span ${layout.spans[i]}` }}>
            <MediaTile a={a} roomId={p.roomId} tabStop={p.tabStop} openable={a.id !== null && !uploading} onOpen={open(a)} {...(i === shown.length - 1 && rest > 0 ? { more: rest } : {})} />
          </div>
        ))}
      </div>
      {overlay}
    </div>
  );
}

// ---- file rows ----

function iconFor(a: ViewAttachment): LucideIcon {
  const type = fileTypeLabel(a.name, a.mime);
  if (/^(ZIP|RAR|7Z|TAR|GZ)$/.test(type)) return FileArchive;
  if (a.mime.startsWith('image/')) return FileImage;
  if (a.mime.startsWith('video/')) return FileVideo;
  if (a.mime.startsWith('audio/')) return FileAudio;
  if (/^(PDF|DOC|DOCX|TXT|RTF|MD|CSV|XLS|XLSX|PPT|PPTX|PAGES|KEY|NUMBERS)$/.test(type) || a.mime.startsWith('text/')) return FileText;
  return FileIcon;
}

/** Each file is asked about once a session. */
const goneFiles = new Map<string, Promise<boolean>>();

/** Whether a file on the server is gone (a 404): a file row has no picture to fail, so it asks. */
function useGone(url: string | null): boolean {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!url) return;
    let live = true;
    let ask = goneFiles.get(url);
    if (!ask) {
      ask = isGone(url);
      goneFiles.set(url, ask);
    }
    void ask.then((g) => live && setGone(g));
    return () => {
      live = false;
    };
  }, [url]);
  return gone;
}

function FileRow({ a, mine, words, tabStop, upload, onCancel, onOpen }: { a: ViewAttachment; mine: boolean; words: string[] | undefined; tabStop: boolean; upload: OutboxStatus | undefined; onCancel(): void; onOpen(): void }) {
  const asked = useGone(a.fullUrl);
  const gone = a.gone === true || asked;
  const [busy, setBusy] = useState(false);
  // The fetched file, kept while the room is open when iOS refused the share (the tap had lapsed): the next tap shares it at once.
  const kept = useRef<File | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    abort.current = ctl;
    return () => {
      ctl.abort();
      kept.current = null;
    };
  }, []);
  const meta = mine ? 'text-mine-meta' : 'text-peer-meta';
  const Icon = gone ? FileX : iconFor(a);
  const uploading = upload !== undefined && upload.kind !== 'failed';
  const pct = upload?.kind === 'uploading' ? upload.pct : upload?.kind === 'sending' ? 100 : 0;
  // A picture or video that was sent as a file says so (Figma: "3.1 MB · HEIC · ส่งเป็นไฟล์").
  const asFile = a.mime.startsWith('image/') || a.mime.startsWith('video/');
  const circle = `grid size-[40px] shrink-0 place-items-center rounded-full ${mine ? 'bg-on-mine/15' : 'bg-bg'}`;
  const row = 'flex w-[262px] max-w-full items-center gap-[12px] px-[12px] py-[10px]';
  // A file without a name was not found by the word that stands in for it.
  const name = <MarkedName text={a.name ?? 'ไฟล์'} words={a.name === null ? undefined : words} on={mine ? 'mine' : 'peer'} className="text-secondary font-bold [overflow-wrap:anywhere]" />;

  const body = uploading ? (
    <>
      {cancellable(upload) ? (
        <button type="button" aria-label="ยกเลิกการส่งไฟล์" onClick={onCancel} className={`${circle} cursor-pointer ${FOCUS_RING}`}>
          <X aria-hidden className="size-[20px]" />
        </button>
      ) : (
        <span className={circle}>
          <Loader aria-hidden className="size-[20px] motion-safe:animate-spin" />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-[4px]">
        {name}
        <span role="progressbar" aria-label="กำลังอัป" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-[3px] overflow-hidden rounded-full bg-current/25">
          <span className="block h-full rounded-full bg-current" style={{ width: `${pct}%` }} />
        </span>
        <span className={`text-caption ${meta}`}>{progressText((a.size * pct) / 100, a.size)}</span>
      </span>
    </>
  ) : (
    <>
      <span aria-hidden className={circle}>
        {busy ? <Loader className="size-[20px] motion-safe:animate-spin" /> : <Icon className="size-[20px]" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        {gone ? (
          <span className={`text-secondary ${meta}`}>ไฟล์นี้ถูกลบแล้ว</span>
        ) : (
          <>
            {name}
            <span className={`text-caption ${meta}`}>
              {formatBytes(a.size)} · {fileTypeLabel(a.name, a.mime)}
              {asFile && ' · ส่งเป็นไฟล์'}
            </span>
          </>
        )}
      </span>
    </>
  );

  // A picture sent as a file opens in the viewer like a photo (R61); the row stays a file row.
  if (a.fullUrl && a.id && !uploading && !gone && a.kind === 'file' && isInlineMime(a.mime)) {
    return (
      <button type="button" data-attachment-id={a.id} onClick={onOpen} tabIndex={tabStop ? 0 : -1} aria-label={`เปิดรูป ${a.name ?? 'ไฟล์'}`} className={`${row} cursor-pointer text-left ${ROW_FOCUS}`}>
        {body}
      </button>
    );
  }

  // Tapping a file downloads it (R41); a file still going up, or gone, is not a link. In the iOS home-screen
  // app a download navigates the app to a file page with no way back, so there it opens beside the app.
  if (a.fullUrl && !uploading && !gone) {
    const { ios, standalone } = currentPlatform();
    const home = ios && standalone;
    const open = home ? { target: '_blank', rel: 'noopener' } : { download: a.name ?? '' };
    const url = a.fullUrl;
    // The iOS home-screen app keeps its cookies apart from the sheet a link opens, so a link there is a blank 401:
    // fetch the file inside the app and hand it to the share sheet. There is no link fallback; a failure says so.
    const alive = () => abort.current?.signal.aborted === false;
    const cannot = () => toast('เครื่องนี้เปิดไฟล์นี้ไม่ได้', { id: `file-cannot:${a.id}` });
    const share = (file: File) => {
      navigator.share({ files: [file] }).then(
        () => undefined,
        (err: unknown) => {
          if (!alive()) return;
          const name = err instanceof Error ? err.name : '';
          if (name === 'AbortError') return;
          if (name === 'NotAllowedError') {
            kept.current = file;
            toast('ไฟล์พร้อมแล้ว แตะอีกครั้งเพื่อเปิด', { id: `file-ready:${a.id}` });
          } else cannot();
        },
      );
    };
    const onTap = (e: MouseEvent) => {
      if (!home) return;
      e.preventDefault();
      if (busy) return;
      const file = kept.current;
      if (file) {
        kept.current = null;
        share(file);
        return;
      }
      setBusy(true);
      fetchAsFile({ id: a.id ?? a.key, name: a.name, mime: a.mime }, abort.current?.signal).then(
        (f) => {
          if (!alive()) return;
          setBusy(false);
          if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [f] }) === true) share(f);
          else cannot();
        },
        () => {
          if (!alive()) return;
          setBusy(false);
          toast('เปิดไฟล์ไม่ได้ ลองอีกครั้ง', { id: `file-failed:${a.id}` });
        },
      );
    };
    return (
      <a href={a.fullUrl} {...open} onClick={onTap} aria-busy={busy || undefined} tabIndex={tabStop ? 0 : -1} aria-label={`ดาวน์โหลด ${a.name ?? 'ไฟล์'}`} className={`${row} cursor-pointer ${ROW_FOCUS}`}>
        {body}
      </a>
    );
  }
  return <div className={row}>{body}</div>;
}

/**
 * The files of a message inside its bubble (spec 7.4, Figma P2–P6): pictures and videos edge to edge
 * (one in its own box, several as an album), then a row for each other file. The caption and the time
 * are the bubble's. `overlayTime` is the time laid over the media when the message has nothing else.
 */
export function AttachmentBody(p: {
  /** The message's room: a thumb kept on the device is kept with its room. */
  roomId: string | null;
  messageId: string;
  mine: boolean;
  files: ViewAttachment[];
  /** The words the message was found by: marked in the names of its files, not of its pictures, which show none. */
  words?: string[];
  tabStop: boolean;
  overlayTime: ReactNode;
  upload: OutboxStatus | undefined;
  onOpenMedia: OpenMedia;
  onCancel(): void;
}) {
  const media = p.files.filter(isMedia);
  const rest = p.files.filter((f) => !isMedia(f));
  return (
    <>
      {media.length > 0 && (
        <MediaBlock roomId={p.roomId} messageId={p.messageId} media={media} tabStop={p.tabStop} overlayTime={p.overlayTime} upload={p.upload} onOpenMedia={p.onOpenMedia} onCancel={p.onCancel} />
      )}
      {rest.map((f) => (
        <FileRow key={f.key} a={f} mine={p.mine} words={p.words} tabStop={p.tabStop} upload={p.upload} onCancel={p.onCancel} onOpen={() => f.id && p.onOpenMedia(p.messageId, f.id)} />
      ))}
    </>
  );
}

/** The time as a sheet over the media. */
export function TimePill({ children }: { children: ReactNode }) {
  return <span className={`flex gap-[6px] ${PILL}`}>{children}</span>;
}
