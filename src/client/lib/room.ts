import { MESSAGE_MAX } from '@/shared/limits';
import type { LocalMessage } from '../store';

/** How close to the end still counts as "at the bottom": new messages keep the list pinned there. */
export const NEAR_BOTTOM_PX = 120;

export interface ScrollBox {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export function distanceFromBottom(b: ScrollBox): number {
  return Math.max(0, b.scrollHeight - b.scrollTop - b.clientHeight);
}

export function isNearBottom(b: ScrollBox): boolean {
  return distanceFromBottom(b) < NEAR_BOTTOM_PX;
}

/** The jump-to-latest button shows once the reader is more than a screen above the end (spec 7.2). */
export function showScrollDown(b: ScrollBox): boolean {
  return distanceFromBottom(b) > b.clientHeight;
}

/** A bottom edge this close below the composer's top still counts as above it (subpixel layout). */
const SEEN_SLACK_PX = 1;

/**
 * The newest message the reader has seen, by its index down the list (spec 7.2: read once it
 * scrolls into view, not as soon as the room opens). Seen means its bottom edge has come up above
 * the composer's top (`viewBottom`); one still under the composer, even in part, is not. Messages
 * scrolled up past the header count, since the reader passed them. Bottoms only grow down the list,
 * so a binary search reads few of them. `bottomOf` gives null for a message not on the page, which
 * never counts. -1 when none is seen.
 */
export function lastSeenIndex(count: number, bottomOf: (i: number) => number | null, viewBottom: number): number {
  let lo = 0;
  let hi = count - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const bottom = bottomOf(mid);
    if (bottom !== null && bottom <= viewBottom + SEEN_SLACK_PX) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/**
 * Messages from the peer after `sinceId` (the last message when the reader left the bottom):
 * the count on the jump-to-latest button. Unsent ones don't count; an unknown id counts none.
 */
export function unseenCount(messages: Pick<LocalMessage, 'id' | 'senderId' | 'deletedAt'>[], sinceId: string | null, meId: string): number {
  if (sinceId === null) return 0;
  const from = messages.findIndex((m) => m.id === sinceId);
  if (from < 0) return 0;
  let n = 0;
  for (let i = from + 1; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.senderId !== meId && m.deletedAt === null) n++;
  }
  return n;
}

/**
 * How far a failed send's bubble fades (MessageItem's `opacity-75`; keep the two in step). Figma D11
 * shows 55%, but faded text blends into the page: at 55% on-mine on bubble-mine is 3.5:1 (light).
 * At 75% the text and a reply quote's text inside still pass AA in both themes (contrast test).
 */
export const FAILED_BUBBLE_OPACITY = 0.75;

/** My bubble's reply quote: an `on-mine` inset at this alpha (MessageItem's `bg-on-mine/10`). */
export const MINE_QUOTE_INSET = 0.1;

/** One line of a message, at most `n` characters (a reply's quote, the reply bar, a toast). */
export function short(text: string | null, n = 60): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

/** Space above a message (spec 7.2): 12 px where a group starts, 4 px inside one. */
export function messageGap(groupStart: boolean): 12 | 4 {
  return groupStart ? 12 : 4;
}

/**
 * Whether one of my messages shows a line under its bubble: the latest one (its status, spec 7.2)
 * and every failed send (its retry). An unsent message never does.
 */
export function showsStatusLine(m: Pick<LocalMessage, 'id' | 'status' | 'deletedAt'>, lastStatusId: string | null): boolean {
  if (m.deletedAt !== null) return false;
  return m.status === 'failed' || m.status === 'checking' || m.id === lastStatusId;
}

/**
 * Whether Enter sends (spec 7.2): only with a fine pointer (a computer), never with Shift (a new
 * line) and never while an IME is composing (keyCode 229 is Safari's composing Enter).
 * On a phone Return always makes a new line.
 */
export function enterSends(e: { key: string; shiftKey: boolean; isComposing: boolean; keyCode: number }, finePointer: boolean): boolean {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return false;
  return finePointer && !e.shiftKey;
}

/**
 * Whether the send button sends: some text or files, the text not too long, online, and the room known to be
 * open. `files` is how many are ready in the tray; `busy` is the tray still preparing (nothing goes yet).
 */
export function canSubmit(i: { text: string; offline: boolean; waiting: boolean; files?: number; busy?: boolean }): boolean {
  if (i.offline || i.waiting || i.busy || i.text.length > MESSAGE_MAX) return false;
  return i.text.trim().length > 0 || (i.files ?? 0) > 0;
}

/**
 * What stands in the composer's place: the closed-room bar once the room takes no messages; the
 * rooms list's load error with a retry while that list failed and this room is not in it (the
 * messages may have loaded, but whether the room takes messages is unknown, and the field would wait
 * forever); otherwise the composer (disabled while the room is not known yet).
 */
export function composerSlot(summary: { canSend: boolean } | undefined, roomsError: boolean): 'composer' | 'closed' | 'roomsError' {
  if (summary) return summary.canSend ? 'composer' : 'closed';
  return roomsError ? 'roomsError' : 'composer';
}

/** The character counter shows once fewer than 200 characters are left (as before). */
export function counterVisible(length: number): boolean {
  return length > MESSAGE_MAX - 200;
}

/**
 * The composer's height: its content, from one line up to `maxLines` lines, then it scrolls.
 * `scrollHeight` holds content and padding; `border` is both borders together. An `empty` field is
 * one line: a browser may count a wrapped placeholder in `scrollHeight` (F16: at a large text size
 * "พิมพ์ข้อความ" took three lines and the empty field stood 168 px tall).
 */
export function fitTextarea(
  i: { scrollHeight: number; lineHeight: number; padding: number; border: number; empty?: boolean },
  maxLines = 5,
): { height: number; scrolls: boolean } {
  if (i.empty) return { height: i.lineHeight + i.padding + i.border, scrolls: false };
  const max = i.lineHeight * maxLines + i.padding + i.border;
  const want = i.scrollHeight + i.border;
  return { height: Math.min(want, max), scrolls: want > max };
}

/** The share of the screen's height the composer may take before it scrolls inside (F16). */
export const COMPOSER_MAX_SHARE = 0.3;

/**
 * How many lines the composer may grow to: five, or fewer when five would take more than
 * COMPOSER_MAX_SHARE of the screen (a large text size, a short screen), but never under two (F16).
 */
export function composerMaxLines(i: { viewport: number; lineHeight: number; padding: number; border: number }): number {
  const fit = Math.floor((i.viewport * COMPOSER_MAX_SHARE - i.padding - i.border) / i.lineHeight);
  return Math.min(5, Math.max(2, fit));
}

/** A screen is short below this many lines of the root font (612 px at 17 px): F16's one-line banner. */
export const SHORT_SCREEN_REM = 36;

/** Short: the visible height holds fewer than SHORT_SCREEN_REM root-font lines (large text, a short screen, the keyboard up). */
export function isShortScreen(viewportPx: number, rootPx: number): boolean {
  return viewportPx < SHORT_SCREEN_REM * rootPx;
}

/** The loading room (Figma D18): seven bubble shapes, theirs on the left and mine on the right. */
export const SKELETON_BUBBLES: readonly { mine: boolean; width: number; lines: 1 | 2 }[] = [
  { mine: false, width: 220, lines: 1 },
  { mine: false, width: 160, lines: 1 },
  { mine: true, width: 200, lines: 1 },
  { mine: false, width: 250, lines: 2 },
  { mine: true, width: 140, lines: 1 },
  { mine: true, width: 230, lines: 2 },
  { mine: false, width: 180, lines: 1 },
];
