import { describe, expect, it } from 'vitest';
import {
  clampPan,
  clampScale,
  DOUBLE_TAP_MS,
  doubleTapZoom,
  fitSize,
  isDoubleTap,
  MAX_SCALE,
  MIN_SCALE,
  panBy,
  pinchTo,
  swipeDecision,
  type Size,
} from '@/client/lib/zoom';

const STAGE: Size = { w: 400, h: 800 };
const IMG: Size = { w: 400, h: 200 }; // fitted: full width, letterboxed in height

describe('fitSize', () => {
  it('contains the picture in the stage without cropping', () => {
    expect(fitSize({ w: 4000, h: 2000 }, STAGE)).toEqual({ w: 400, h: 200 });
    expect(fitSize({ w: 1000, h: 4000 }, STAGE)).toEqual({ w: 200, h: 800 });
  });
  it('an unknown size fills the stage', () => expect(fitSize(null, STAGE)).toEqual(STAGE));
});

describe('clampScale', () => {
  it('stays within 1x and 4x', () => {
    expect([MIN_SCALE, MAX_SCALE]).toEqual([1, 4]);
    expect(clampScale(0.3)).toBe(1);
    expect(clampScale(2.5)).toBe(2.5);
    expect(clampScale(9)).toBe(4);
    expect(clampScale(Number.NaN)).toBe(1);
  });
});

describe('clampPan', () => {
  it('does not move at 1x', () => expect(clampPan({ scale: 1, x: 50, y: -50 }, IMG, STAGE)).toEqual({ scale: 1, x: 0, y: 0 }));
  it('keeps an edge of the picture from leaving its side of the screen', () => {
    // 2x: 800 wide in a 400 stage -> may slide 200 either way. Height 400 in 800: no room, stays centred.
    expect(clampPan({ scale: 2, x: 500, y: 90 }, IMG, STAGE)).toEqual({ scale: 2, x: 200, y: 0 });
    expect(clampPan({ scale: 2, x: -500, y: 0 }, IMG, STAGE)).toEqual({ scale: 2, x: -200, y: 0 });
    expect(clampPan({ scale: 2, x: 120, y: 0 }, IMG, STAGE)).toEqual({ scale: 2, x: 120, y: 0 });
  });
  it('a tall picture pans vertically only once it is bigger than the stage', () => {
    const tall: Size = { w: 200, h: 800 };
    expect(clampPan({ scale: 2, x: 0, y: 900 }, tall, STAGE)).toEqual({ scale: 2, x: 0, y: 400 });
  });
});

describe('panBy', () => {
  it('moves by the finger and clamps; does nothing at 1x', () => {
    expect(panBy({ scale: 2, x: 10, y: 0 }, 30, 40, IMG, STAGE)).toEqual({ scale: 2, x: 40, y: 0 });
    expect(panBy({ scale: 2, x: 190, y: 0 }, 30, 0, IMG, STAGE)).toEqual({ scale: 2, x: 200, y: 0 });
    expect(panBy({ scale: 1, x: 0, y: 0 }, 30, 40, IMG, STAGE)).toEqual({ scale: 1, x: 0, y: 0 });
  });
});

describe('pinchTo', () => {
  const start = { scale: 1, x: 0, y: 0 };
  it('scales by the change in finger distance and clamps', () => {
    expect(pinchTo(start, 100, { x: 0, y: 0 }, 200, { x: 0, y: 0 }, IMG, STAGE).scale).toBe(2);
    expect(pinchTo(start, 100, { x: 0, y: 0 }, 900, { x: 0, y: 0 }, IMG, STAGE).scale).toBe(4);
    expect(pinchTo({ scale: 2, x: 0, y: 0 }, 100, { x: 0, y: 0 }, 10, { x: 0, y: 0 }, IMG, STAGE).scale).toBe(1);
  });
  it('keeps the point between the fingers under them (centres are from the stage centre)', () => {
    // fingers centred 100px right of the middle; doubling: that point stays, so the picture moves left 100.
    const t = pinchTo(start, 100, { x: 100, y: 0 }, 200, { x: 100, y: 0 }, IMG, STAGE);
    expect(t).toEqual({ scale: 2, x: -100, y: 0 });
  });
  it('follows the fingers as they move together', () => {
    const t = pinchTo({ scale: 2, x: 0, y: 0 }, 100, { x: 0, y: 0 }, 100, { x: 30, y: 0 }, IMG, STAGE);
    expect(t).toEqual({ scale: 2, x: 30, y: 0 });
  });
  it('returns to the middle when it ends at 1x', () => {
    expect(pinchTo({ scale: 2, x: 120, y: 0 }, 100, { x: 0, y: 0 }, 50, { x: 0, y: 0 }, IMG, STAGE)).toEqual({ scale: 1, x: 0, y: 0 });
  });
});

describe('doubleTapZoom', () => {
  it('zooms to 2x around the tap point', () => {
    const t = doubleTapZoom({ scale: 1, x: 0, y: 0 }, { x: 100, y: 0 }, IMG, STAGE);
    expect(t).toEqual({ scale: 2, x: -100, y: 0 });
  });
  it('zooms back to 1x from any zoom', () => {
    expect(doubleTapZoom({ scale: 3, x: 50, y: 0 }, { x: 0, y: 0 }, IMG, STAGE)).toEqual({ scale: 1, x: 0, y: 0 });
  });
  it('a tap near the edge is clamped so the picture does not leave its side', () => {
    expect(doubleTapZoom({ scale: 1, x: 0, y: 0 }, { x: 200, y: 0 }, IMG, STAGE)).toEqual({ scale: 2, x: -200, y: 0 });
  });
});

describe('isDoubleTap', () => {
  const a = { t: 1000, x: 100, y: 100 };
  it('is two taps close in time and place', () => {
    expect(DOUBLE_TAP_MS).toBe(300);
    expect(isDoubleTap(a, { t: 1250, x: 110, y: 95 })).toBe(true);
  });
  it('is not when too slow, too far or alone', () => {
    expect(isDoubleTap(a, { t: 1400, x: 100, y: 100 })).toBe(false);
    expect(isDoubleTap(a, { t: 1100, x: 200, y: 100 })).toBe(false);
    expect(isDoubleTap(null, { t: 1100, x: 100, y: 100 })).toBe(false);
  });
});

describe('swipeDecision', () => {
  const at1 = { scale: 1, width: 400, startX: 200 };
  it('a left swipe is the next item and a right swipe the previous', () => {
    expect(swipeDecision({ ...at1, dx: -90, dy: 5 })).toBe('next');
    expect(swipeDecision({ ...at1, dx: 90, dy: 5 })).toBe('prev');
  });
  it('a short or mostly vertical move is nothing', () => {
    expect(swipeDecision({ ...at1, dx: -30, dy: 0 })).toBe('none');
    expect(swipeDecision({ ...at1, dx: -90, dy: 120 })).toBe('none');
  });
  it('never changes item while zoomed', () => expect(swipeDecision({ ...at1, scale: 2, dx: -200, dy: 0 })).toBe('none'));
  it('a swipe that starts at the left edge is the system back, not ours', () => expect(swipeDecision({ ...at1, startX: 10, dx: 200, dy: 0 })).toBe('none'));
  it('a fast flick counts even when short', () => expect(swipeDecision({ ...at1, dx: -40, dy: 0, velocity: 0.8 })).toBe('next'));
});
