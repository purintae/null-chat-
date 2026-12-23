import { FORWARDED } from '@/shared/forward';
import type { LocalMessage } from '../store';
import { swipeReplyState } from './gesture';

/** Hold a bubble this long (touch or pen) to open its menu (spec 7.2: about half a second). */
export const LONG_PRESS_MS = 500;
/** A finger that moves further than this before the hold ends is scrolling or swiping, not holding. */
export const PRESS_SLOP_PX = 8;
/** A swiped bubble follows the finger this far at most (spec 7.2, D9). */
export const SWIPE_MAX_PX = 72;

export function canForward(m: LocalMessage) {
  return m.status === 'sent' && !m.localAttachments?.length && m.deletedAt === null && !m.filesGone && m.type !== 'system';
}

/** Any message the server has stored and still shows, mine or not. The room must be open too, and its pins known. */
export function canPin(m: LocalMessage) {
  return m.status === 'sent' && !m.localAttachments?.length && m.deletedAt === null && m.type !== 'system';
}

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
  m: Pick<LocalMessage, 'status' | 'deletedAt' | 'text'> & { flags?: number },
  c: { mine: boolean; roomOpen: boolean },
): MessageActions {
  const live = m.deletedAt === null;
  const stored = m.status === 'sent';
  const hasText = live && m.text !== null && m.text !== '';
  const canChange = c.mine && live && stored && c.roomOpen;
  return { reply: live && stored && c.roomOpen, copy: hasText, edit: canChange && hasText && !((m.flags ?? 0) & FORWARDED), unsend: canChange };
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

  const end = () => {
    cancel?.();
    cancel = null;
    start = null;
  };

  return {
    down(x, y) {
      end();
      start = { x, y };
      cancel = schedule(() => {
        cancel = null;
        start = null;
        o.onFire();
      }, delay);
    },
    move(x, y) {
      if (start && Math.hypot(x - start.x, y - start.y) > slop) end();
    },
    end,
  };
}

/** After a hold opened a menu, the click its release may send is swallowed for this long at most. */
export const RELEASE_CLICK_MS = 400;

/**
 * Swallows the one click that ends a hold (iOS sends it when the finger lifts after a long press),
 * so it neither acts on what is under the finger (a quote's jump) nor counts as a press outside the
 * menu the hold just opened. Registered on the window in the capture phase when the hold fires,
 * before the menu opens, so it runs ahead of any listener the menu adds. It stops at that click, at
 * the next press, or RELEASE_CLICK_MS after the finger lifts (a release that sends no click).
 */
export function swallowReleaseClick(win: Window, pointerId: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const off = () => {
    clearTimeout(timer);
    win.removeEventListener('click', swallow, true);
    win.removeEventListener('pointerdown', off, true);
    win.removeEventListener('pointerup', lifted, true);
    win.removeEventListener('pointercancel', lifted, true);
  };
  const swallow = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    off();
  };
  const lifted = (e: Event) => {
    if ('pointerId' in e && e.pointerId !== pointerId) return;
    clearTimeout(timer);
    timer = setTimeout(off, RELEASE_CLICK_MS);
  };
  win.addEventListener('click', swallow, true);
  win.addEventListener('pointerdown', off, true);
  win.addEventListener('pointerup', lifted, true);
  win.addEventListener('pointercancel', lifted, true);
  // A finger never lifted (the page lost it): give up after a while all the same.
  timer = setTimeout(off, 10_000);
  return off;
}

/** The menu of one message: open, closing (fading out) or gone (null). */
export type MenuState<A> = { id: string; anchor: A; open: boolean } | null;
export type MenuEvent<A> = { type: 'open'; id: string; anchor: A } | { type: 'close'; id: string } | { type: 'closed'; id: string };

/**
 * Which message's menu shows. A close or "closed" only ever ends the menu it came from: one that
 * arrives late, after another message's menu opened, changes nothing (a stale close once shut the
 * next menu the moment it opened).
 */
export function menuReducer<A>(s: MenuState<A>, e: MenuEvent<A>): MenuState<A> {
  switch (e.type) {
    case 'open':
      return { id: e.id, anchor: e.anchor, open: true };
    case 'close':
      return s && s.id === e.id && s.open ? { ...s, open: false } : s;
    case 'closed':
      return s && s.id === e.id && !s.open ? null : s;
  }
}

/** A menu may take this long after it opens to see the end of the hold that opened it. */
export const HOLD_RELEASE_MS = 1500;

/**
 * Whether a close is only the end of the hold that opened the menu: the finger lifting off the
 * lifted bubble shortly after it opened (iOS clicks it, and may focus it). That is not a press
 * outside the menu, so the menu stays.
 */
export function isHoldRelease(i: { reason: string; onAnchor: boolean; sinceOpenMs: number }): boolean {
  return (i.reason === 'outside-press' || i.reason === 'focus-out') && i.onAnchor && i.sinceOpenMs < HOLD_RELEASE_MS;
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
