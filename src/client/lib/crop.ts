import type { Point, Size } from './zoom';

/**
 * The profile-photo crop screen's gestures as plain maths, so they can be tested without a screen
 * (the component only turns pointer events into these calls). Modelled on lib/zoom.ts.
 *
 * `n` is the photo in its own oriented pixels, `d` the circle's diameter in screen px. A view is
 * `scale` (screen px per photo px) and the photo's middle `(x, y)` in screen px from the circle's
 * middle. Points (pinch centres, the pointer) are in px from the circle's middle too. The photo is
 * always kept covering the whole circle.
 */
export interface View {
  scale: number;
  x: number;
  y: number;
}
export interface SourceSquare {
  x: number;
  y: number;
  size: number;
}

/** How far past "just covers the circle" a photo may be zoomed. */
export const CROP_MAX_ZOOM = 4;
/** The space kept clear on each side of the circle. */
export const CIRCLE_MARGIN = 24;

/** The circle: the crop area's width less a margin each side, and no taller than the area less the same. */
export function circleDiameter(area: Size): number {
  return Math.max(0, Math.min(area.w, area.h) - 2 * CIRCLE_MARGIN);
}

/** The scale at which the photo's short side just spans the circle. 1 for an empty photo. */
export function minScale(n: Size, d: number): number {
  const short = Math.min(n.w, n.h);
  return short > 0 && d > 0 ? d / short : 1;
}

export const maxScale = (n: Size, d: number): number => minScale(n, d) * CROP_MAX_ZOOM;

/** `+ 0` turns -0 into 0. */
const bound = (v: number, b: number): number => Math.max(-b, Math.min(b, v)) + 0;

/** The photo centred and just covering the circle. */
export const initialView = (n: Size, d: number): View => ({ scale: minScale(n, d), x: 0, y: 0 });

/** Scale into [min, max]; the photo may slide only as far as it overhangs the circle. */
export function clampView(t: View, n: Size, d: number): View {
  const lo = minScale(n, d);
  const scale = Number.isFinite(t.scale) ? Math.min(maxScale(n, d), Math.max(lo, t.scale)) : lo;
  return {
    scale,
    x: bound(Number.isFinite(t.x) ? t.x : 0, Math.max(0, (n.w * scale - d) / 2)),
    y: bound(Number.isFinite(t.y) ? t.y : 0, Math.max(0, (n.h * scale - d) / 2)),
  };
}

export const panBy = (t: View, dx: number, dy: number, n: Size, d: number): View => clampView({ scale: t.scale, x: t.x + dx, y: t.y + dy }, n, d);

/** `t` at a new scale, with the photo's point that was under `from` moved to sit under `to`. */
function scaleAround(t: View, scale: number, from: Point, to: Point): View {
  const px = (from.x - t.x) / t.scale;
  const py = (from.y - t.y) / t.scale;
  return { scale, x: to.x - scale * px, y: to.y - scale * py };
}

/** The wheel (and a trackpad pinch, which arrives as ctrl + wheel): `factor` times the scale, about the pointer. */
export function zoomAbout(t: View, factor: number, at: Point, n: Size, d: number): View {
  const scale = Math.min(maxScale(n, d), Math.max(minScale(n, d), t.scale * factor));
  return clampView(scaleAround(t, scale, at, at), n, d);
}

/** Two fingers: the scale follows the change in their distance and the point between them stays under them. */
export function pinchTo(start: View, startDist: number, startCentre: Point, dist: number, centre: Point, n: Size, d: number): View {
  const raw = startDist > 0 ? (start.scale * dist) / startDist : start.scale;
  const scale = Math.min(maxScale(n, d), Math.max(minScale(n, d), raw));
  return clampView(scaleAround(start, scale, startCentre, centre), n, d);
}

/** The square of the photo, in its own oriented pixels, that the circle shows. Always inside the photo. */
export function sourceSquare(t: View, n: Size, d: number): SourceSquare {
  const v = clampView(t, n, d);
  const size = Math.min(Math.round(d / v.scale), Math.min(n.w, n.h));
  const x = Math.round(n.w / 2 - v.x / v.scale - d / v.scale / 2);
  const y = Math.round(n.h / 2 - v.y / v.scale - d / v.scale / 2);
  return { x: Math.max(0, Math.min(n.w - size, x)), y: Math.max(0, Math.min(n.h - size, y)), size };
}
