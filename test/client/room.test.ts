import { describe, expect, it } from 'vitest';
import { KEYBOARD_MIN_PX, viewportInsets } from '@/client/lib/keyboard';
import {
  NEAR_BOTTOM_PX,
  SKELETON_BUBBLES,
  canSubmit,
  composerMaxLines,
  composerSlot,
  counterVisible,
  distanceFromBottom,
  enterSends,
  fitTextarea,
  isNearBottom,
  isShortScreen,
  lastSeenIndex,
  messageGap,
  short,
  showScrollDown,
  showsStatusLine,
  unseenCount,
} from '@/client/lib/room';
import { MESSAGE_MAX } from '@/shared/limits';

const box = (scrollTop: number, scrollHeight = 3000, clientHeight = 800) => ({ scrollTop, scrollHeight, clientHeight });

describe('scroll position', () => {
  it('measures the distance to the end, never below 0', () => {
    expect(distanceFromBottom(box(2200))).toBe(0);
    expect(distanceFromBottom(box(1000))).toBe(1200);
    expect(distanceFromBottom(box(2300))).toBe(0); // iOS rubber band past the end
  });
  it(`counts as at the bottom within ${NEAR_BOTTOM_PX} px`, () => {
    expect(isNearBottom(box(2200 - NEAR_BOTTOM_PX + 1))).toBe(true);
    expect(isNearBottom(box(2200 - NEAR_BOTTOM_PX))).toBe(false);
  });
  it('shows the jump-to-latest button only past one screen from the end', () => {
    expect(showScrollDown(box(2200 - 800))).toBe(false);
    expect(showScrollDown(box(2200 - 801))).toBe(true);
    expect(showScrollDown(box(0, 700, 800))).toBe(false); // a short room never scrolls
  });
});

describe('lastSeenIndex', () => {
  // Bottom edges on screen, down the list; the composer's top is at 700.
  const at = (bottoms: (number | null)[]) => (i: number) => bottoms[i] ?? null;
  it('is the last message at the bottom of the room', () => expect(lastSeenIndex(4, at([100, 300, 500, 670]), 700)).toBe(3));
  it('stops at the composer: a reader scrolled up has not seen what is still under it', () =>
    expect(lastSeenIndex(5, at([-400, 200, 640, 760, 1200]), 700)).toBe(2));
  it('needs the whole message above the composer, not just its top', () => expect(lastSeenIndex(2, at([300, 701.5]), 700)).toBe(0));
  it('allows 1 px of rounding at the edge', () => expect(lastSeenIndex(2, at([300, 700.8]), 700)).toBe(1));
  it('counts messages scrolled up past the header (the reader passed them)', () => expect(lastSeenIndex(3, at([-900, -300, 900]), 700)).toBe(1));
  it('is -1 when nothing is above the composer or the room is empty', () => {
    expect(lastSeenIndex(2, at([800, 900]), 700)).toBe(-1);
    expect(lastSeenIndex(0, at([]), 700)).toBe(-1);
  });
  it('never counts a message that is not on the page', () => expect(lastSeenIndex(3, at([100, 200, null]), 700)).toBe(1));
  it('reads few positions in a long room (it runs on every scroll)', () => {
    let reads = 0;
    const i = lastSeenIndex(1000, (k) => (reads++, k * 10), 4000);
    expect(i).toBe(400);
    expect(reads).toBeLessThanOrEqual(12);
  });
});

describe('unseenCount', () => {
  const msgs = [
    { id: 'a', senderId: 'peer', deletedAt: null },
    { id: 'b', senderId: 'me', deletedAt: null },
    { id: 'c', senderId: 'peer', deletedAt: null },
    { id: 'd', senderId: 'peer', deletedAt: 9 },
    { id: 'e', senderId: 'me', deletedAt: null },
    { id: 'f', senderId: 'peer', deletedAt: null },
  ];
  it("counts the peer's messages after the one I left at, not mine and not unsent ones", () => expect(unseenCount(msgs, 'b', 'me')).toBe(2));
  it('is 0 at the bottom (no mark) or when the mark is unknown', () => {
    expect(unseenCount(msgs, null, 'me')).toBe(0);
    expect(unseenCount(msgs, 'zz', 'me')).toBe(0);
    expect(unseenCount(msgs, 'f', 'me')).toBe(0);
  });
});

describe('bubbles', () => {
  it('leaves 12 px above a group and 4 px inside one', () => {
    expect(messageGap(true)).toBe(12);
    expect(messageGap(false)).toBe(4);
  });
  it('shows a status line under my latest message only', () => {
    expect(showsStatusLine({ id: 'm9', status: 'sent', deletedAt: null }, 'm9')).toBe(true);
    expect(showsStatusLine({ id: 'm8', status: 'sent', deletedAt: null }, 'm9')).toBe(false);
    expect(showsStatusLine({ id: 'm8', status: 'sending', deletedAt: null }, 'm9')).toBe(false);
  });
  it('shows the retry line under every failed send, latest or not', () => {
    expect(showsStatusLine({ id: 'm8', status: 'failed', deletedAt: null }, 'm9')).toBe(true);
    expect(showsStatusLine({ id: 'm8', status: 'failed', deletedAt: null }, null)).toBe(true);
  });
  it('never shows one under an unsent message', () => expect(showsStatusLine({ id: 'm9', status: 'sent', deletedAt: 5 }, 'm9')).toBe(false));
  it('loads as seven bubble shapes on both sides', () => {
    expect(SKELETON_BUBBLES).toHaveLength(7);
    expect(SKELETON_BUBBLES.some((b) => b.mine)).toBe(true);
    expect(SKELETON_BUBBLES.some((b) => !b.mine)).toBe(true);
  });
});

describe('composer', () => {
  const enter = (over: Partial<{ key: string; shiftKey: boolean; isComposing: boolean; keyCode: number }> = {}) => ({
    key: 'Enter',
    shiftKey: false,
    isComposing: false,
    keyCode: 13,
    ...over,
  });
  it('sends on Enter with a mouse or trackpad', () => expect(enterSends(enter(), true)).toBe(true));
  it('makes a new line on Shift+Enter', () => expect(enterSends(enter({ shiftKey: true }), true)).toBe(false));
  it('makes a new line on a phone (coarse pointer)', () => expect(enterSends(enter(), false)).toBe(false));
  it('never sends while an IME is composing', () => {
    expect(enterSends(enter({ isComposing: true }), true)).toBe(false);
    expect(enterSends(enter({ keyCode: 229 }), true)).toBe(false);
  });
  it('ignores other keys', () => expect(enterSends(enter({ key: 'a', keyCode: 65 }), true)).toBe(false));

  it('can send text that is not blank and not too long, online, in a room known to be open', () => {
    expect(canSubmit({ text: 'สวัสดี', offline: false, waiting: false })).toBe(true);
    expect(canSubmit({ text: '   \n ', offline: false, waiting: false })).toBe(false);
    expect(canSubmit({ text: 'x'.repeat(MESSAGE_MAX), offline: false, waiting: false })).toBe(true);
    expect(canSubmit({ text: 'x'.repeat(MESSAGE_MAX + 1), offline: false, waiting: false })).toBe(false);
  });
  it('cannot send offline or before the room summary is known', () => {
    expect(canSubmit({ text: 'สวัสดี', offline: true, waiting: false })).toBe(false);
    expect(canSubmit({ text: 'สวัสดี', offline: false, waiting: true })).toBe(false);
  });
  it('shows the counter once fewer than 200 characters are left', () => {
    expect(counterVisible(MESSAGE_MAX - 200)).toBe(false);
    expect(counterVisible(MESSAGE_MAX - 199)).toBe(true);
  });
  it('grows with its text up to five lines, then scrolls', () => {
    const one = { scrollHeight: 46, lineHeight: 24, padding: 22, border: 2 };
    expect(fitTextarea(one)).toEqual({ height: 48, scrolls: false });
    expect(fitTextarea({ ...one, scrollHeight: 24 * 5 + 22 })).toEqual({ height: 144, scrolls: false });
    expect(fitTextarea({ ...one, scrollHeight: 24 * 9 + 22 })).toEqual({ height: 144, scrolls: true });
  });
  // F16: at root 34 px a line is 48 px. An empty field is one line whatever its placeholder does,
  // and on a short screen the field stops at fewer lines.
  it('is one line while empty, even if the placeholder wraps', () => {
    const big = { lineHeight: 48, padding: 22, border: 2 };
    expect(fitTextarea({ ...big, scrollHeight: 48 * 3 + 22, empty: true })).toEqual({ height: 72, scrolls: false });
    expect(fitTextarea({ ...big, scrollHeight: 48 * 3 + 22 })).toEqual({ height: 168, scrolls: false });
  });
  it('stops at the lines it is given, then scrolls', () => {
    const big = { lineHeight: 48, padding: 22, border: 2 };
    expect(fitTextarea({ ...big, scrollHeight: 48 * 5 + 22 }, 3)).toEqual({ height: 168, scrolls: true });
  });
  it('grows to at most 30% of the screen, 2 to 5 lines', () => {
    const box = { padding: 22, border: 2 };
    expect(composerMaxLines({ ...box, viewport: 568, lineHeight: 48 })).toBe(3);
    expect(composerMaxLines({ ...box, viewport: 568, lineHeight: 24 })).toBe(5);
    expect(composerMaxLines({ ...box, viewport: 852, lineHeight: 24 })).toBe(5);
    expect(composerMaxLines({ ...box, viewport: 300, lineHeight: 48 })).toBe(2);
  });
  it('calls a screen short below 36 lines of the root font', () => {
    expect(isShortScreen(568, 34)).toBe(true);
    expect(isShortScreen(568, 17)).toBe(true);
    expect(isShortScreen(667, 17)).toBe(false);
    expect(isShortScreen(852, 23)).toBe(false);
    expect(isShortScreen(852, 28)).toBe(true);
  });
});

describe('viewportInsets', () => {
  it('is all zero without a visual viewport', () => expect(viewportInsets(844, null)).toEqual({ top: 0, bottom: 0, keyboard: false }));
  it('lifts the composer by the keyboard when the page did not pan', () =>
    expect(viewportInsets(844, { height: 508, offsetTop: 0, scale: 1 })).toEqual({ top: 0, bottom: 336, keyboard: true }));
  it('moves the header down and lifts the composer less when iOS panned the view', () =>
    expect(viewportInsets(844, { height: 508, offsetTop: 200, scale: 1 })).toEqual({ top: 200, bottom: 136, keyboard: true }));
  it('a fully panned view needs no lift, but the keyboard is still up', () =>
    expect(viewportInsets(844, { height: 508, offsetTop: 336, scale: 1 })).toEqual({ top: 336, bottom: 0, keyboard: true }));
  it(`a toolbar-sized difference (under ${KEYBOARD_MIN_PX} px) is not a keyboard`, () =>
    expect(viewportInsets(844, { height: 790, offsetTop: 0 }).keyboard).toBe(false));
  it('ignores offsets while pinch-zoomed', () => expect(viewportInsets(844, { height: 300, offsetTop: 120, scale: 2 })).toEqual({ top: 0, bottom: 0, keyboard: false }));
});

describe('short', () => {
  it('keeps one line of a message, at most n characters', () => {
    expect(short('บรรทัดแรก\n  บรรทัดสอง ')).toBe('บรรทัดแรก บรรทัดสอง');
    expect(short('abcdef', 4)).toBe('abcd…');
    expect(short('abcd', 4)).toBe('abcd');
    expect(short(null)).toBe('');
  });
});

describe('composerSlot (what stands where the composer goes)', () => {
  it('the composer while the room is open, or not known yet and the rooms list is still coming', () => {
    expect(composerSlot({ canSend: true }, false)).toBe('composer');
    expect(composerSlot({ canSend: true }, true)).toBe('composer'); // a later refresh failed: the old list still says
    expect(composerSlot(undefined, false)).toBe('composer'); // waiting (the field is disabled meanwhile)
  });
  it('the closed bar once the room no longer takes messages', () => {
    expect(composerSlot({ canSend: false }, false)).toBe('closed');
    expect(composerSlot({ canSend: false }, true)).toBe('closed');
  });
  it('the rooms error with a retry when the list failed and this room is not in it: never a field that never wakes', () => {
    expect(composerSlot(undefined, true)).toBe('roomsError');
  });
});
