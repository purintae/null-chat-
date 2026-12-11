import { describe, expect, it } from 'vitest';
import { EDGE_GUARD_PX, SWIPE_REPLY_PX, swipeReplyState } from '@/client/lib/gesture';

describe('swipeReplyState', () => {
  it('constants', () => expect([SWIPE_REPLY_PX, EDGE_GUARD_PX]).toEqual([60, 24]));
  it('ignores swipes starting at the edge', () => expect(swipeReplyState(10, 50, 0)).toBe('ignore'));
  it('ignores vertical movement', () => expect(swipeReplyState(100, 20, 30)).toBe('ignore'));
  it('ignores leftward movement', () => {
    expect(swipeReplyState(100, -30, 0)).toBe('ignore');
    expect(swipeReplyState(100, 0, 0)).toBe('ignore');
  });
  it('tracks then triggers', () => {
    expect(swipeReplyState(100, 30, 0)).toBe('tracking');
    expect(swipeReplyState(100, 59, 0)).toBe('tracking');
    expect(swipeReplyState(100, 61, 0)).toBe('trigger');
  });
});
