export const SWIPE_REPLY_PX = 60;
export const EDGE_GUARD_PX = 24;

/** Swipe-right-to-reply: ignore edge starts (system back), vertical drags and leftward moves. */
export function swipeReplyState(startX: number, dx: number, dy: number): 'ignore' | 'tracking' | 'trigger' {
  if (startX < EDGE_GUARD_PX) return 'ignore';
  if (Math.abs(dy) > Math.abs(dx)) return 'ignore';
  if (dx <= 0) return 'ignore';
  return dx >= SWIPE_REPLY_PX ? 'trigger' : 'tracking';
}
