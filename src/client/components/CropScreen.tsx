import { GlassScope } from '../ui/GlassScope';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { circleDiameter, clampView, initialView, panBy, pinchTo, sourceSquare, zoomAbout, type SourceSquare, type View } from '../lib/crop';
import type { Point, Size } from '../lib/zoom';
import { Button } from '../ui/Button';

/** Wheel: a mouse notch zooms a little; a trackpad pinch (ctrl + wheel) sends small deltas, so it gets a bigger factor. */
const WHEEL_STEP = 0.002;
const PINCH_WHEEL_STEP = 0.01;

/** Where the screen goes: over the app shell (the same box as the viewer), or the whole window when there is none. */
const shellOrBody = (): Element => document.querySelector('.app-shell') ?? document.body;

/**
 * The profile photo's crop screen (Figma P11.2): a modal overlay owned by the profile page. One
 * gesture surface: a drag or one finger pans, two fingers pinch about their middle, the wheel (and a
 * trackpad pinch) zooms about the pointer; the photo always covers the circle (lib/crop.ts). With
 * nothing touched "ใช้รูปนี้" crops the middle. `natural` is the picture's size as `url` draws it
 * (orientation applied), which is also what `squareCrop` decodes. `onConfirm` returns a Promise: the
 * button stays pending until it settles, and the screen is not cancellable meanwhile.
 */
export function CropScreen({
  url,
  natural,
  onCancel,
  onConfirm,
}: {
  url: string;
  natural: Size;
  onCancel(): void;
  onConfirm(square: SourceSquare): Promise<void>;
}) {
  const [host] = useState(shellOrBody);
  const inShell = host !== document.body;
  const root = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false); // the guard: two presses in one tick cannot both pass

  const d = circleDiameter(box);
  const ready = d > 0 && natural.w > 0 && natural.h > 0;
  const cur = clampView(view ?? initialView(natural, d), natural, d);
  const curRef = useRef(cur);
  curRef.current = cur;
  const dRef = useRef(d);
  dRef.current = d;

  // The crop area's size, kept up to date (the circle follows it).
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setBox((b) => (b.w === r.width && b.h === r.height ? b : { w: r.width, h: r.height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Modal: the page beneath is inert, focus moves in. The opener takes focus back (the profile page does that).
  useEffect(() => {
    const me = root.current;
    const covered = Array.from(host.children).filter((el): el is HTMLElement => el instanceof HTMLElement && el !== me && !el.inert);
    for (const el of covered) el.inert = true;
    me?.focus({ preventScroll: true });
    return () => {
      for (const el of covered) el.inert = false;
    };
  }, [host]);

  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busyRef.current) return;
      e.preventDefault();
      cancelRef.current();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  /** px from the circle's middle, which is the crop area's middle. */
  const fromMiddle = (clientX: number, clientY: number): Point => {
    const r = area.current!.getBoundingClientRect();
    return { x: clientX - (r.left + r.width / 2), y: clientY - (r.top + r.height / 2) };
  };

  // The wheel needs preventDefault, which React's (passive) onWheel cannot do.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (dRef.current <= 0) return;
      const step = e.ctrlKey ? PINCH_WHEEL_STEP : WHEEL_STEP;
      const r = el.getBoundingClientRect();
      // Firefox's wheel reports lines (and some pages): a line is about 16 px, a page the area's height.
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1);
      const factor = Math.exp(-delta * step);
      const at = { x: e.clientX - (r.left + r.width / 2), y: e.clientY - (r.top + r.height / 2) };
      setView(zoomAbout(curRef.current, factor, at, natural, dRef.current));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [natural]);

  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<{ x: number; y: number; from: View } | null>(null);
  const pinch = useRef<{ dist: number; centre: Point; from: View } | null>(null);
  const pair = (): [Point, Point] | null => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? [a, b] : null;
  };
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const middle = (a: Point, b: Point) => fromMiddle((a.x + b.x) / 2, (a.y + b.y) / 2);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!ready || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const two = pointers.current.size === 2 ? pair() : null;
    if (two) {
      drag.current = null;
      pinch.current = { dist: dist(two[0], two[1]), centre: middle(two[0], two[1]), from: curRef.current };
    } else if (pointers.current.size === 1) {
      drag.current = { x: e.clientX, y: e.clientY, from: curRef.current };
    }
  };

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const two = pair();
    if (two && pinch.current) {
      setView(pinchTo(pinch.current.from, pinch.current.dist, pinch.current.centre, dist(two[0], two[1]), middle(two[0], two[1]), natural, d));
      return;
    }
    const g = drag.current;
    if (g) setView(panBy(g.from, e.clientX - g.x, e.clientY - g.y, natural, d));
  };

  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    pinch.current = null;
    // A finger left a pinch: the one that stays carries on as a pan from where the view is now.
    const rest = [...pointers.current.values()][0];
    drag.current = rest ? { x: rest.x, y: rest.y, from: curRef.current } : null;
  };

  const confirm = async () => {
    if (!ready || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await onConfirm(sourceSquare(curRef.current, natural, d));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const r = d / 2;
  const cx = box.w / 2;
  const cy = box.h / 2;
  const hole = `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${d} 0a${r} ${r} 0 1 0 ${-d} 0Z`;

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label="จัดรูปโปรไฟล์"
      tabIndex={-1}
      className={`${inShell ? 'absolute' : 'fixed'} inset-0 z-50 flex flex-col overflow-hidden bg-media-bg text-media-ink outline-none`}
    >
      <h2 className="px-[16px] pt-[calc(env(safe-area-inset-top)_+_16px)] text-center text-body font-bold">จัดรูปโปรไฟล์</h2>
      <div
        ref={area}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        className="relative mt-[48px] min-h-0 flex-1 touch-none overflow-hidden select-none"
      >
        {ready && (
          <>
            <img
              alt=""
              src={url}
              draggable={false}
              className="pointer-events-none absolute top-1/2 left-1/2 max-w-none"
              style={{
                width: natural.w,
                height: natural.h,
                marginLeft: -natural.w / 2,
                marginTop: -natural.h / 2,
                transform: `translate(${cur.x}px, ${cur.y}px) scale(${cur.scale})`,
              }}
            />
            <svg aria-hidden className="pointer-events-none absolute inset-0 size-full">
              <path fillRule="evenodd" d={`M0 0H${box.w}V${box.h}H0Z${hole}`} className="fill-media-bg/60" />
              <circle cx={cx} cy={cy} r={r - 1} strokeWidth={2} className="fill-none stroke-media-ink" />
            </svg>
          </>
        )}
      </div>
      <p className="mt-[16px] px-[16px] text-center text-caption text-media-ink/80">ลากเพื่อเลื่อน ใช้สองนิ้วเพื่อซูม</p>
      <GlassScope>
        <div className="mt-[40px] grid grid-cols-2 gap-[8px] px-[16px] pb-[max(env(safe-area-inset-bottom),22px)]">
          <Button kind="secondary" size="lg" full label="ยกเลิก" disabled={busy} onClick={onCancel} className="bg-media-ink/14! text-media-ink!" />
          <Button kind="primary" size="lg" full label="ใช้รูปนี้" disabled={!ready} onClick={confirm} className="bg-media-ink! text-media-bg!" />
        </div>
      </GlassScope>
    </div>,
    host,
  );
}
