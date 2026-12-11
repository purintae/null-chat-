import type { LocalMessage } from '../store';
import { swipeReplyState } from './gesture';

/** Hold a bubble this long (touch or pen) to open its menu (spec 7.2: about half a second). */
export const LONG_PRESS_MS = 500;
/** A finger that moves further than this before the hold ends is scrolling or swiping, not holding. */
export const PRESS_SLOP_PX = 8;
/** A swiped bubble follows the finger this far at most (spec 7.2, D9). */
export const SWIPE_MAX_PX = 72;

export interface MessageActions {
  reply: boolean;
  copy: boolean;
  edit: boolean;
  unsend: boolean;
}

/**
 * What a message's menu offers (spec 7.2, D8).
 * - Reply: a message the server has stored, not unsent, in an open room (a closed room has no
 *   composer to reply from).
 * - Copy: any message that still has text. The bubble's own text can't be selected (long press
 *   opens the menu), so this copies the whole message.
 * - Edit and unsend: my own stored message, not unsent, in an open room. Plan 1: once a friend is
 *   blocked or removed, my messages in that room can no longer be changed.
 */
export function messageActions(
  m: Pick<LocalMessage, 'status' | 'deletedAt' | 'text'>,
  c: { mine: boolean; roomOpen: boolean },
): MessageActions {
  const live = m.deletedAt === null;
  const stored = m.status === 'sent';
  const hasText = live && m.text !== null && m.text !== '';
  const canChange = c.mine && live && stored && c.roomOpen;
  return { reply: live && stored && c.roomOpen, copy: hasText, edit: canChange && hasText, unsend: canChange };
}

export function hasActions(a: MessageActions): boolean {
  return a.reply || a.copy || a.edit || a.unsend;
}

export interface LongPress {
  /** A finger or pen went down at x, y (a mouse never starts one: it has right click). */
  down(x: number, y: number): void;
  /** Moving further than the slop is a scroll or a swipe: no menu. */
  move(x: number, y: number): void;
  /** Lifted, cancelled, or the list scrolled. */
  end(): void;
  /** True once after a press that opened the menu: the click that may follow it must not also act. */
  takeFired(): boolean;
}

/**
 * The long press that opens a message's menu: fires after `delay` ms unless the finger lifts or
 * moves more than `slop` px first. `schedule` is setTimeout by default (tests pass their own clock).
 */
export function createLongPress(o: {
  onFire(): void;
  delay?: number;
  slop?: number;
  schedule?: (fn: () => void, ms: number) => () => void;
}): LongPress {
  const delay = o.delay ?? LONG_PRESS_MS;
  const slop = o.slop ?? PRESS_SLOP_PX;
  const schedule =
    o.schedule ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms);
      return () => clearTimeout(t);
    });
  let start: { x: number; y: number } | null = null;
  let cancel: (() => void) | null = null;
  let fired = false;

  const end = () => {
    cancel?.();
    cancel = null;
    start = null;
  };

  return {
    down(x, y) {
      end();
      // A press that opened the menu and was never followed by a click must not eat this one's.
      fired = false;
      start = { x, y };
      cancel = schedule(() => {
        cancel = null;
        start = null;
        fired = true;
        o.onFire();
      }, delay);
    },
    move(x, y) {
      if (start && Math.hypot(x - start.x, y - start.y) > slop) end();
    },
    end,
    takeFired() {
      const was = fired;
      fired = false;
      return was;
    },
  };
}

export interface SwipeTrack {
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  /** pending: not yet past the slop; tracking: a rightward swipe; ignored: a scroll, a leftward or edge start. */
  phase: 'pending' | 'tracking' | 'ignored';
}

export function swipeStart(x: number, y: number): SwipeTrack {
  return { startX: x, startY: y, dx: 0, dy: 0, phase: 'pending' };
}

/**
 * Swipe-to-reply (spec 7.2, D9): the gesture is decided once the finger has moved past the slop.
 * Mostly vertical, leftward, or started at the screen's left edge (iOS's own back swipe) and it is
 * ignored for good, so the list scrolls as usual; otherwise the bubble follows the finger.
 */
export function swipeMove(t: SwipeTrack, x: number, y: number): SwipeTrack {
  const dx = x - t.startX;
  const dy = y - t.startY;
  if (t.phase !== 'pending') return { ...t, dx, dy };
  if (Math.max(Math.abs(dx), Math.abs(dy)) <= PRESS_SLOP_PX) return { ...t, dx, dy };
  return { ...t, dx, dy, phase: swipeReplyState(t.startX, dx, dy) === 'ignore' ? 'ignored' : 'tracking' };
}

/** How far the bubble sits to the right while tracking: the finger, up to SWIPE_MAX_PX. */
export function swipeOffset(t: SwipeTrack): number {
  return t.phase === 'tracking' ? Math.min(Math.max(t.dx, 0), SWIPE_MAX_PX) : 0;
}

/** Let go now and it replies (past SWIPE_REPLY_PX, still mostly sideways). */
export function swipeArmed(t: SwipeTrack): boolean {
  return t.phase === 'tracking' && swipeReplyState(t.startX, t.dx, t.dy) === 'trigger';
}

/**
 * The roving tab stop of the message list (spec 13): where ArrowUp, ArrowDown, Home and End move
 * it from `index` in a list of `count` messages, or null for any other key. No wrapping: the ends
 * of a chat are its oldest and its latest message.
 */
export function rovingTarget(key: string, index: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowUp':
      return Math.max(0, index - 1);
    case 'ArrowDown':
      return Math.min(count - 1, index + 1);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** The one message in the tab order: the one last focused while it is still listed, else the latest. */
export function rovingStop(ids: readonly string[], focused: string | null): string | null {
  if (focused !== null && ids.includes(focused)) return focused;
  return ids[ids.length - 1] ?? null;
}
