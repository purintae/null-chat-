import { EDGE_GUARD_PX } from './gesture';

/**
 * The viewer's picture gestures as plain maths (pinch, pan, double tap, swipe), so they can be tested
 * without a screen. Pure: the component only turns pointer events into these calls (R39: our own
 * pointer-event zoom, not the browser's page zoom).
 *
 * A transform moves the picture by (x, y) px from the middle of the stage, then scales it about its
 * own middle: CSS `translate(x, y) scale(s)`. Points ("centres", taps) are in px from the stage's middle.
 */
export interface Size {
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}
export interface Transform {
  scale: number;
  x: number;
  y: number;
}

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
/** What a double tap zooms to. */
export const DOUBLE_TAP_SCALE = 2;
/** Two taps this close in time and place are a double tap. */
export const DOUBLE_TAP_MS = 300;
export const DOUBLE_TAP_PX = 30;
/** A swipe changes item from this far (or less when it is a fast flick). */
export const SWIPE_MIN_PX = 60;
const FLICK_MIN_PX = 24;
const FLICK_SPEED = 0.5; // px per ms
/** Below this a picture counts as not zoomed (float noise from pinching back to 1x). */
const ZOOMED = MIN_SCALE + 0.01;

export const IDENTITY: Transform = { scale: MIN_SCALE, x: 0, y: 0 };

export const isZoomed = (t: Pick<Transform, 'scale'>): boolean => t.scale > ZOOMED;

export function clampScale(s: number): number {
  if (!Number.isFinite(s)) return MIN_SCALE;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
}

/** The picture as `object-fit: contain` draws it in the stage (an unknown size fills the stage). */
export function fitSize(natural: Size | null, stage: Size): Size {
  if (!natural || natural.w <= 0 || natural.h <= 0) return stage;
  const k = Math.min(stage.w / natural.w, stage.h / natural.h);
  return { w: Math.round(natural.w * k), h: Math.round(natural.h * k) };
}

/** `+ 0` turns -0 into 0. */
const clamp = (v: number, bound: number): number => Math.max(-bound, Math.min(bound, v)) + 0;

/**
 * Keeps the picture's edge from leaving its side of the screen: it may slide only as far as it
 * overhangs the stage, and not at all along a side where it is smaller than the stage.
 */
export function clampPan(t: Transform, img: Size, stage: Size): Transform {
  const scale = clampScale(t.scale);
  if (!isZoomed({ scale })) return { scale, x: 0, y: 0 };
  return {
    scale,
    x: clamp(t.x, Math.max(0, (img.w * scale - stage.w) / 2)),
    y: clamp(t.y, Math.max(0, (img.h * scale - stage.h) / 2)),
  };
}

/** One finger dragging a zoomed picture. */
export function panBy(t: Transform, dx: number, dy: number, img: Size, stage: Size): Transform {
  return clampPan({ scale: t.scale, x: t.x + dx, y: t.y + dy }, img, stage);
}

/** `t` at a new scale, with the picture's point that was under `from` moved to sit under `to`. */
function scaleAround(t: Transform, scale: number, from: Point, to: Point): Transform {
  const px = (from.x - t.x) / t.scale;
  const py = (from.y - t.y) / t.scale;
  return { scale, x: to.x - scale * px, y: to.y - scale * py };
}

/**
 * Two fingers: the scale follows the change in their distance, and the point between them stays
 * under them (so a pinch zooms where the fingers are, and two fingers moving together pan).
 */
export function pinchTo(start: Transform, startDist: number, startCentre: Point, dist: number, centre: Point, img: Size, stage: Size): Transform {
  const scale = startDist > 0 ? clampScale((start.scale * dist) / startDist) : start.scale;
  return clampPan(scaleAround(start, scale, startCentre, centre), img, stage);
}

/** A double tap: back to 1x when zoomed, else to 2x around the tap. */
export function doubleTapZoom(t: Transform, at: Point, img: Size, stage: Size): Transform {
  if (isZoomed(t)) return { ...IDENTITY };
  return clampPan(scaleAround(t, DOUBLE_TAP_SCALE, at, at), img, stage);
}

export interface Tap extends Point {
  t: number;
}

export function isDoubleTap(prev: Tap | null, tap: Tap): boolean {
  return prev !== null && tap.t - prev.t <= DOUBLE_TAP_MS && Math.hypot(tap.x - prev.x, tap.y - prev.y) <= DOUBLE_TAP_PX;
}

/**
 * What a finished one-finger drag does: 'next' (a swipe left), 'prev' (right) or 'none'. Only at 1x
 * (zoomed, the drag pans), never from the left edge (that is the system back), and not for a
 * mostly vertical move. `velocity` is px per ms; a fast flick counts even when short.
 */
export function swipeDecision(m: { dx: number; dy: number; scale: number; width: number; startX: number; velocity?: number }): 'next' | 'prev' | 'none' {
  if (isZoomed(m) || m.startX < EDGE_GUARD_PX) return 'none';
  const ax = Math.abs(m.dx);
  if (Math.abs(m.dy) > ax) return 'none';
  const far = ax >= Math.min(SWIPE_MIN_PX, m.width * 0.25);
  const flick = ax >= FLICK_MIN_PX && Math.abs(m.velocity ?? 0) >= FLICK_SPEED;
  if (!far && !flick) return 'none';
  return m.dx < 0 ? 'next' : 'prev';
}
