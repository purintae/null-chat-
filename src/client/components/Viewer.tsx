import { GlassScope } from '../ui/GlassScope';
import { useForward } from './useForward';
import { Forward, Share, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { peerDisplayName } from '../copy';
import { fileUrl } from '../lib/media';
import { downloadFile, fetchAsFile, fileNameOf, saveFile } from '../lib/saveMedia';
import { EDGE_GUARD_PX } from '../lib/gesture';
import { viewerItems, viewerStamp, type ViewerItem } from '../lib/viewer';
import {
  clampPan,
  doubleTapZoom,
  fitSize,
  IDENTITY,
  isDoubleTap,
  isZoomed,
  panBy,
  pinchTo,
  swipeDecision,
  type Point,
  type Size,
  type Tap,
  type Transform,
} from '../lib/zoom';
import { useNav } from '../nav/NavProvider';
import { shownList } from '../oldRange';
import { useRoomsData, useRoomsList } from '../rooms';
import { useSession } from '../session';

/** The focus ring on the viewer's always-dark ground (the app's ink ring would vanish on it). */
const RING = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-media-ink';
/** Figma P7: a round 48 px button, a flat 14% light fill. */
const ROUND = `relative flex size-[48px] cursor-pointer items-center justify-center rounded-full bg-media-bg/55 text-media-ink disabled:cursor-default ${RING}`;
/** The 14% light fill over a 55% dark base: Figma's look on the dark letterbox, and still dark over a bright picture (R55). */
const ROUND_FILL = 'absolute inset-0 rounded-full bg-media-ink/14 group-active/round:bg-media-ink/25';
/** Text that stays legible over a bright picture (R55). */
const TEXT_SHADOW = '[text-shadow:0_0_6px_var(--color-media-bg),0_1px_3px_var(--color-media-bg)]';
/** The part of a video's bottom edge left to its own controls: a swipe that starts there is theirs. */
const VIDEO_CONTROLS_PX = 96;

const thumbUrl = (a: ViewerItem): string | null => (a.hasThumb ? `${fileUrl(a.id)}/thumb` : null);
const asTransform = (t: Transform) => `translate(${t.x}px, ${t.y}px) scale(${t.scale})`;

/** The point in stage terms: px from the stage's middle. */
function fromMiddle(rect: DOMRect, clientX: number, clientY: number): Point {
  return { x: clientX - (rect.left + rect.width / 2), y: clientY - (rect.top + rect.height / 2) };
}

/**
 * One picture, zoomable (R39): pinch to 4x, drag to pan when zoomed, double tap for 2x and back,
 * a horizontal swipe for the neighbour at 1x. All pointer events (CSS `touch-action: none` hands the
 * touches to us instead of the browser's own page zoom); the maths is lib/zoom.ts. A left-edge swipe
 * is the system back: it fires popstate and never reaches here as a swipe (swipeDecision's edge guard).
 */
function ImageStage({ item, onStep, hasPrev, hasNext }: { item: ViewerItem; onStep(by: 1 | -1): void; hasPrev: boolean; hasNext: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const [tf, setTf] = useState<Transform>(IDENTITY);
  const tfNow = useRef(tf);
  tfNow.current = tf;
  /** How far a 1x drag has pulled the picture sideways (follows the finger, snaps back on release). */
  const [pull, setPull] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  /** A picture sent as a file has no stored size: its own, once loaded, stands in (the fit is held at the stage until then). */
  const [natural, setNatural] = useState<Size | null>(null);
  const known: Size | null = item.width && item.height ? { w: item.width, h: item.height } : natural;

  /** The picture's box in the stage, for clipping its blurred placeholder. */
  const [fit, setFit] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const rect = stage.current?.getBoundingClientRect();
    if (rect) setFit(fitSize(known, { w: rect.width, h: rect.height }));
  }, [known?.w, known?.h]);

  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<{ x: number; y: number; t: number; from: Transform; moved: boolean; fromPinch: boolean; vx: number; lastX: number; lastT: number } | null>(null);
  const pinch = useRef<{ dist: number; centre: Point; from: Transform } | null>(null);
  const lastTap = useRef<Tap | null>(null);

  const sizes = (): { img: Size; box: Size; rect: DOMRect } | null => {
    const rect = stage.current?.getBoundingClientRect();
    if (!rect) return null;
    const box = { w: rect.width, h: rect.height };
    return { rect, box, img: fitSize(known, box) };
  };
  const startDrag = (e: PointerEvent, from: Transform, moved: boolean) => {
    drag.current = { x: e.clientX, y: e.clientY, t: e.timeStamp, from, moved, fromPinch: false, vx: 0, lastX: e.clientX, lastT: e.timeStamp };
  };
  const pair = (): [Point, Point] | null => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? [a, b] : null;
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) startDrag(e, tfNow.current, false);
    const two = pointers.current.size === 2 ? pair() : null;
    const s = sizes();
    if (two && s) {
      drag.current = null;
      setPull(0);
      pinch.current = {
        dist: Math.hypot(two[0].x - two[1].x, two[0].y - two[1].y),
        centre: fromMiddle(s.rect, (two[0].x + two[1].x) / 2, (two[0].y + two[1].y) / 2),
        from: tfNow.current,
      };
    }
  };

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const s = sizes();
    if (!s) return;
    const two = pair();
    if (two && pinch.current) {
      const dist = Math.hypot(two[0].x - two[1].x, two[0].y - two[1].y);
      const centre = fromMiddle(s.rect, (two[0].x + two[1].x) / 2, (two[0].y + two[1].y) / 2);
      setTf(pinchTo(pinch.current.from, pinch.current.dist, pinch.current.centre, dist, centre, s.img, s.box));
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 8) d.moved = true;
    const dt = e.timeStamp - d.lastT;
    if (dt > 0) d.vx = (e.clientX - d.lastX) / dt;
    d.lastX = e.clientX;
    d.lastT = e.timeStamp;
    if (isZoomed(d.from)) setTf(panBy(d.from, dx, dy, s.img, s.box));
    else if (!d.fromPinch && d.x >= EDGE_GUARD_PX && Math.abs(dx) > Math.abs(dy)) setPull(dx);
  };

  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const s = sizes();
    if (pinch.current) {
      // The second finger left: the first carries on as a pan, never as a tap or a swipe.
      pinch.current = null;
      const rest = [...pointers.current.values()][0];
      const t = tfNow.current;
      const settled = s && t.scale > 1.05 ? clampPan(t, s.img, s.box) : IDENTITY;
      setTf(settled);
      drag.current = rest ? { x: rest.x, y: rest.y, t: e.timeStamp, from: settled, moved: true, fromPinch: true, vx: 0, lastX: rest.x, lastT: e.timeStamp } : null;
      return;
    }
    const d = drag.current;
    drag.current = null;
    setPull(0);
    if (!d || !s) return;
    if (!d.moved) {
      const tap: Tap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
      if (isDoubleTap(lastTap.current, tap)) {
        lastTap.current = null;
        setTf(doubleTapZoom(tfNow.current, fromMiddle(s.rect, e.clientX, e.clientY), s.img, s.box));
      } else lastTap.current = tap;
      return;
    }
    if (d.fromPinch) return;
    const verdict = swipeDecision({ dx: e.clientX - d.x, dy: e.clientY - d.y, scale: d.from.scale, width: s.box.w, startX: d.x, velocity: d.vx });
    if (verdict === 'next' && hasNext) onStep(1);
    else if (verdict === 'prev' && hasPrev) onStep(-1);
  };

  const onCancel = (e: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) {
      pinch.current = null;
      drag.current = null;
      setPull(0);
    }
  };

  const thumb = thumbUrl(item);
  const shown: Transform = { ...tf, x: tf.x + pull };
  return (
    <div
      ref={stage}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onCancel}
      className="absolute inset-0 touch-none overflow-hidden select-none"
    >
      <div className="absolute inset-0" style={{ transform: asTransform(shown) }}>
        {/* Both go once the full picture is there: a transparent one would show them through. The blur is clipped to the picture's own box. */}
        {!loaded && item.placeholder && fit && (
          <div aria-hidden className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden" style={{ width: fit.w, height: fit.h }}>
            <img alt="" src={item.placeholder} draggable={false} className="size-full scale-110 object-cover blur-[10px]" />
          </div>
        )}
        {!loaded && thumb && <img aria-hidden alt="" src={thumb} draggable={false} className="absolute inset-0 size-full object-contain" />}
        <img
          alt=""
          src={fileUrl(item.id)}
          draggable={false}
          decoding="async"
          onLoad={(e) => {
            const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
            if (w > 0 && h > 0) setNatural({ w, h });
            setLoaded(true);
          }}
          onError={() => setFailed(true)}
          className={`absolute inset-0 size-full object-contain ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      </div>
      {failed && !loaded && (
        <p role="status" className="absolute inset-x-0 top-1/2 -translate-y-1/2 px-[32px] text-center text-secondary text-media-ink">
          โหลดรูปไม่ได้
        </p>
      )}
    </div>
  );
}

/**
 * A video with its own controls. The picture's gestures stay off (they would fight the scrubber): a
 * horizontal swipe that starts above the controls changes item, and the arrow keys do too. It sits
 * clear of the buttons above and the sender line below so neither covers the controls.
 */
function VideoStage({ item, onStep, hasPrev, hasNext }: { item: ViewerItem; onStep(by: 1 | -1): void; hasPrev: boolean; hasNext: boolean }) {
  const start = useRef<{ x: number; y: number; t: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    start.current = rect.bottom - e.clientY > VIDEO_CONTROLS_PX ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dx = e.clientX - s.x;
    const verdict = swipeDecision({ dx, dy: e.clientY - s.y, scale: 1, width: e.currentTarget.clientWidth, startX: s.x, velocity: dx / Math.max(1, e.timeStamp - s.t) });
    if (verdict === 'next' && hasNext) onStep(1);
    else if (verdict === 'prev' && hasPrev) onStep(-1);
  };
  const poster = thumbUrl(item);
  return (
    <div
      onPointerDown={onDown}
      onPointerUp={onUp}
      onPointerCancel={() => (start.current = null)}
      className="absolute inset-0 flex touch-pan-y items-center justify-center pt-[calc(env(safe-area-inset-top)_+_72px)] pb-[calc(env(safe-area-inset-bottom)_+_82px)]"
    >
      <video
        key={item.id}
        controls
        playsInline
        preload="metadata"
        src={fileUrl(item.id)}
        {...(poster ? { poster } : {})}
        aria-label={item.name ?? 'วิดีโอ'}
        onError={() => setFailed(true)}
        className="max-h-full max-w-full bg-media-bg"
      />
      {failed && (
        <p role="status" className="absolute inset-x-0 top-1/2 px-[32px] text-center text-secondary text-media-ink">
          เล่นวิดีโอไม่ได้
        </p>
      )}
    </div>
  );
}

/**
 * The full-screen viewer (spec 7.4, Figma P7), over the room it was opened from. Opened by the nav
 * stack's viewer route: close, Escape and the back or edge swipe all pop that route, so the room is
 * still there, as it was. It pages through the pictures and videos of what the room shows (viewerItems) and
 * is always dark, in both themes. No transitions, so reduced motion needs nothing.
 */
export function Viewer({ roomId, attachmentId, preview }: {
  roomId: string;
  attachmentId: string;
  preview?: { items: ViewerItem[]; close: () => void };
}) {
  const nav = useNav();
  const forward = useForward(nav.back);
  const { me } = useSession();
  const { states } = useRoomsData();
  const { rooms } = useRoomsList();
  const closeButton = useRef<HTMLButtonElement>(null);
  const [curId, setCurId] = useState(attachmentId);
  const lastIndex = useRef(0);

  const state = states[roomId];
  const shown = useMemo(() => state && shownList(state, false), [state]);
  const { items, index } = useMemo(() => {
    if (preview) return { items: preview.items, index: preview.items.findIndex((a) => a.id === curId) };
    const messages = shown ? shown.order.map((id) => shown.messages.get(id)).filter((m): m is NonNullable<typeof m> => !!m) : [];
    return viewerItems(messages, curId);
  }, [shown, curId, preview]);
  // The shown item went away (it was unsent while open): stay near where it was; nothing left closes.
  const at = index >= 0 ? index : Math.min(lastIndex.current, items.length - 1);
  const item = items[at];
  const itemId = item?.id;
  useEffect(() => {
    lastIndex.current = Math.max(0, at);
  }, [at]);
  useEffect(() => {
    if (itemId !== undefined && itemId !== curId) setCurId(itemId);
  }, [itemId, curId]);
  const empty = item === undefined;
  const back = preview?.close ?? nav.back;
  useEffect(() => {
    if (empty && !forward.active) back();
  }, [empty, back, forward.active]);

  const step = useCallback(
    (by: 1 | -1) => {
      const next = items[at + by];
      if (next) setCurId(next.id);
    },
    [items, at],
  );

  // Focus: the close button on open; back to the tile that opened it on close (the tile that carries
  // this attachment's id: the "+N" tile of an album opens its own picture too).
  useEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      const tile = document.querySelector<HTMLElement>(`[data-attachment-id="${CSS.escape(attachmentId)}"]`);
      if (tile?.isConnected) tile.focus({ preventScroll: true });
    };
  }, [attachmentId]);

  useEffect(() => {
    if (forward.active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        back();
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey && !e.ctrlKey && !e.metaKey && !(e.target instanceof HTMLVideoElement)) {
        e.preventDefault();
        step(e.key === 'ArrowRight' ? 1 : -1);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [back, step, forward.active]);

  // An image is fetched as a File once it is the current one, so "บันทึกหรือแชร์" can call share()
  // inside the tap (R49). A video is fetched on the tap.
  const [ready, setReady] = useState<{ id: string; file: File } | null>(null);
  const imageId = item && item.kind !== 'video' ? item.id : undefined;
  const imageItem = item && item.kind !== 'video' ? item : undefined;
  useEffect(() => {
    if (!imageItem) return;
    const abort = new AbortController();
    fetchAsFile(imageItem, abort.signal).then(
      (file) => setReady({ id: imageItem.id, file }),
      () => undefined,
    );
    return () => abort.abort();
    // The id is the identity of the file: another render of the same picture must not fetch again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageId]);

  const [saving, setSaving] = useState(false);
  const saveAbort = useRef<AbortController | null>(null);
  // Closing the viewer stops a video still being fetched for saving: nothing is shared or downloaded after.
  useEffect(() => () => saveAbort.current?.abort(), []);
  const save = () => {
    if (!item || saving) return;
    const target = { url: fileUrl(item.id), name: fileNameOf(item) };
    if (item.kind !== 'video') {
      // Straight into saveFile: no await first, so share() runs inside this tap.
      void saveFile({ file: ready?.id === item.id ? ready.file : null, ...target });
      return;
    }
    setSaving(true);
    const abort = new AbortController();
    saveAbort.current = abort;
    void fetchAsFile(item, abort.signal)
      .catch(() => null)
      .then((file) => (abort.signal.aborted ? undefined : saveFile({ file, ...target })))
      .catch(() => {
        if (!abort.signal.aborted) downloadFile(target.url, target.name);
      })
      .finally(() => {
        if (!abort.signal.aborted) setSaving(false);
      });
  };

  const peer = rooms?.find((r) => r.id === roomId)?.peer ?? null;
  const sender = item ? (item.senderId === me.id ? 'คุณ' : peer ? peerDisplayName(peer) : '') : '';
  const total = items.length;
  const spoken = `${item?.kind === 'video' ? 'วิดีโอ' : 'รูป'}ที่ ${at + 1} จาก ${total}`;

  return (
    <div role="dialog" aria-modal="true" aria-label="ดูรูปและวิดีโอ" className="absolute inset-0 z-40 overflow-hidden bg-media-bg text-media-ink">
      <GlassScope>{forward.dialog}</GlassScope>
      {item && !forward.active &&
        (item.kind === 'video' ? (
          <VideoStage key={item.id} item={item} onStep={step} hasPrev={at > 0} hasNext={at < total - 1} />
        ) : (
          <ImageStage key={item.id} item={item} onStep={step} hasPrev={at > 0} hasNext={at < total - 1} />
        ))}
      <div className="pointer-events-none absolute inset-x-[16px] top-[calc(env(safe-area-inset-top)_+_4px)] grid grid-cols-[minmax(48px,1fr)_auto_minmax(48px,1fr)] items-center">
        <button ref={closeButton} type="button" aria-label="ปิด" onClick={back} className={`group/round pointer-events-auto ${ROUND}`}>
          <span aria-hidden className={ROUND_FILL} />
          <X aria-hidden className="relative size-[22px]" />
        </button>
        <p aria-live="polite" aria-atomic className={`text-center text-body font-bold whitespace-nowrap ${TEXT_SHADOW}`}>
          <span aria-hidden>
            {at + 1} / {total}
          </span>
          <span className="sr-only">{item ? spoken : ''}</span>
        </p>
        <div className="flex justify-self-end">
          {!preview && item && (
            <button type="button" aria-label="ส่งต่อ" className={`group/round pointer-events-auto ${ROUND}`}
              onClick={() => {
                const message = shown?.messages.get(item.messageId);
                if (message && message.deletedAt === null) forward.open(message, item.id);
              }}>
              <span aria-hidden className={ROUND_FILL} />
              <Forward aria-hidden className="relative size-[22px]" />
            </button>
          )}
          <button type="button" aria-label="บันทึกหรือแชร์" aria-busy={saving} disabled={!item || saving} onClick={save} className={`group/round pointer-events-auto ${ROUND}`}>
            <span aria-hidden className={ROUND_FILL} />
            <Share aria-hidden className="relative size-[22px]" />
          </button>
        </div>
      </div>
      {item && (
        <div className={`pointer-events-none absolute bottom-[calc(env(safe-area-inset-bottom)_+_26px)] left-[16px] flex max-w-[calc(100%_-_32px)] flex-col gap-[2px] ${TEXT_SHADOW}`}>
          {sender !== '' && <p className="truncate text-secondary font-bold">{sender}</p>}
          <p className="text-caption text-media-ink/80">{viewerStamp(item.createdAt, Date.now())}</p>
        </div>
      )}
    </div>
  );
}
