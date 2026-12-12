import { describe, expect, it } from 'vitest';
import { circleDiameter, clampView, initialView, maxScale, minScale, panBy, pinchTo, sourceSquare, zoomAbout } from '@/client/lib/crop';

// A 2000 x 1000 photo (oriented) under a 300 px circle.
const N = { w: 2000, h: 1000 };
const D = 300;

describe('circleDiameter', () => {
  it('is the width minus 24 on each side, limited by the height', () => {
    expect(circleDiameter({ w: 393, h: 524 })).toBe(345);
    expect(circleDiameter({ w: 393, h: 200 })).toBe(152);
    expect(circleDiameter({ w: 10, h: 10 })).toBe(0);
  });
});

describe('scale limits', () => {
  it('min just covers the circle with the short side; max is 4x min', () => {
    expect(minScale(N, D)).toBeCloseTo(0.3);
    expect(maxScale(N, D)).toBeCloseTo(1.2);
    expect(minScale({ w: 500, h: 800 }, D)).toBeCloseTo(0.6);
  });
  it('an empty photo or circle does not divide by zero', () => {
    expect(minScale({ w: 0, h: 0 }, D)).toBe(1);
  });
});

describe('initialView', () => {
  it('is centred at the min scale', () => {
    expect(initialView(N, D)).toEqual({ scale: 0.3, x: 0, y: 0 });
  });
});

describe('clampView', () => {
  it('clamps the scale to [min, max]', () => {
    expect(clampView({ scale: 0.01, x: 0, y: 0 }, N, D).scale).toBeCloseTo(0.3);
    expect(clampView({ scale: 9, x: 0, y: 0 }, N, D).scale).toBeCloseTo(1.2);
    expect(clampView({ scale: NaN, x: 0, y: 0 }, N, D).scale).toBeCloseTo(0.3);
  });
  it('keeps the circle covered: the photo may slide only as far as it overhangs', () => {
    // at min scale the photo is 600 x 300: it overhangs 150 each way sideways and not at all vertically
    expect(clampView({ scale: 0.3, x: 999, y: 999 }, N, D)).toEqual({ scale: 0.3, x: 150, y: 0 });
    expect(clampView({ scale: 0.3, x: -999, y: -999 }, N, D)).toEqual({ scale: 0.3, x: -150, y: 0 });
    // at 0.6: 1200 x 600 -> 450 / 150
    expect(clampView({ scale: 0.6, x: 999, y: -999 }, N, D)).toEqual({ scale: 0.6, x: 450, y: -150 });
  });
  it('never returns -0', () => {
    expect(Object.is(clampView({ scale: 0.3, x: 0, y: -5 }, N, D).y, 0)).toBe(true);
  });
});

describe('panBy', () => {
  it('moves and clamps', () => {
    expect(panBy({ scale: 0.6, x: 0, y: 0 }, 100, 40, N, D)).toEqual({ scale: 0.6, x: 100, y: 40 });
    expect(panBy({ scale: 0.6, x: 400, y: 0 }, 100, 0, N, D).x).toBe(450);
  });
});

describe('zoomAbout', () => {
  it('keeps the photo point under the pointer where it was', () => {
    const t = { scale: 0.6, x: 50, y: 20 };
    const at = { x: 100, y: -30 };
    const next = zoomAbout(t, 1.5, at, N, D);
    expect(next.scale).toBeCloseTo(0.9);
    // the source point under `at` before and after
    const before = { x: (at.x - t.x) / t.scale, y: (at.y - t.y) / t.scale };
    const after = { x: (at.x - next.x) / next.scale, y: (at.y - next.y) / next.scale };
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });
  it('stops at max and at min', () => {
    expect(zoomAbout({ scale: 1.1, x: 0, y: 0 }, 10, { x: 0, y: 0 }, N, D).scale).toBeCloseTo(1.2);
    const out = zoomAbout({ scale: 0.4, x: 30, y: 0 }, 0.01, { x: 90, y: 40 }, N, D);
    expect(out.scale).toBeCloseTo(0.3);
    expect(out.y).toBe(0);
  });
});

describe('pinchTo', () => {
  it('scales by the change in finger distance about the pinch centre', () => {
    const start = { scale: 0.6, x: 0, y: 0 };
    const c = { x: 60, y: 0 };
    const next = pinchTo(start, 100, c, 150, c, N, D);
    expect(next.scale).toBeCloseTo(0.9);
    expect((c.x - next.x) / next.scale).toBeCloseTo((c.x - start.x) / start.scale);
  });
  it('two fingers moving together pan', () => {
    const start = { scale: 0.6, x: 0, y: 0 };
    const next = pinchTo(start, 100, { x: 0, y: 0 }, 100, { x: 40, y: 10 }, N, D);
    expect(next).toEqual({ scale: 0.6, x: 40, y: 10 });
  });
  it('ignores a zero start distance', () => {
    expect(pinchTo({ scale: 0.6, x: 0, y: 0 }, 0, { x: 0, y: 0 }, 50, { x: 0, y: 0 }, N, D).scale).toBeCloseTo(0.6);
  });
  it('clamps at the limits', () => {
    expect(pinchTo({ scale: 0.6, x: 0, y: 0 }, 10, { x: 0, y: 0 }, 1000, { x: 0, y: 0 }, N, D).scale).toBeCloseTo(1.2);
  });
});

describe('sourceSquare', () => {
  it('at open: the centre square of the short side', () => {
    expect(sourceSquare(initialView(N, D), N, D)).toEqual({ x: 500, y: 0, size: 1000 });
  });
  it('panning right shows more of the photo on the left', () => {
    // photo moved 150 px right on screen = 500 source px to the left of centre
    expect(sourceSquare({ scale: 0.3, x: 150, y: 0 }, N, D)).toEqual({ x: 0, y: 0, size: 1000 });
    expect(sourceSquare({ scale: 0.3, x: -150, y: 0 }, N, D)).toEqual({ x: 1000, y: 0, size: 1000 });
  });
  it('zoomed in: a smaller square', () => {
    const sq = sourceSquare({ scale: 0.6, x: 0, y: 0 }, N, D);
    expect(sq).toEqual({ x: 750, y: 250, size: 500 });
  });
  it('stays inside the photo even with float noise', () => {
    const sq = sourceSquare({ scale: 0.3000001, x: 150.0001, y: 0 }, N, D);
    expect(sq.x).toBeGreaterThanOrEqual(0);
    expect(sq.x + sq.size).toBeLessThanOrEqual(2000);
  });
});
