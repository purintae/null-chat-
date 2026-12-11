import { describe, expect, it } from 'vitest';
import {
  LONG_PRESS_MS,
  PRESS_SLOP_PX,
  SWIPE_MAX_PX,
  createLongPress,
  hasActions,
  messageActions,
  rovingStop,
  rovingTarget,
  swipeArmed,
  swipeMove,
  swipeOffset,
  swipeStart,
} from '@/client/lib/messageActions';
import { otherRoomToast } from '@/client/lib/otherRoomToast';
import type { Message, RoomEvent } from '@/shared/protocol';

describe('messageActions', () => {
  const sent = { status: 'sent' as const, deletedAt: null, text: 'สวัสดี' };
  const open = { mine: true, roomOpen: true };

  it('offers everything on my stored message in an open room', () => {
    expect(messageActions(sent, open)).toEqual({ reply: true, copy: true, edit: true, unsend: true });
  });
  it('offers reply and copy only on the peer’s message', () => {
    expect(messageActions(sent, { mine: false, roomOpen: true })).toEqual({ reply: true, copy: true, edit: false, unsend: false });
  });
  it('a closed room (blocked, unfriended): copy only — no composer to reply from, no changing', () => {
    expect(messageActions(sent, { mine: true, roomOpen: false })).toEqual({ reply: false, copy: true, edit: false, unsend: false });
  });
  it('a message still sending or failed: copy only (the server has no such message yet)', () => {
    for (const status of ['sending', 'failed'] as const) {
      expect(messageActions({ ...sent, status }, open)).toEqual({ reply: false, copy: true, edit: false, unsend: false });
    }
  });
  it('an unsent message offers nothing, so it opens no menu', () => {
    const a = messageActions({ ...sent, deletedAt: 123 }, open);
    expect(a).toEqual({ reply: false, copy: false, edit: false, unsend: false });
    expect(hasActions(a)).toBe(false);
  });
  it('no text: nothing to copy or edit, still repliable and unsendable', () => {
    expect(messageActions({ ...sent, text: null }, open)).toEqual({ reply: true, copy: false, edit: false, unsend: true });
  });
});

describe('createLongPress', () => {
  /** A hand-driven clock: `tick(ms)` runs what is due. */
  function clock() {
    let now = 0;
    const jobs: { at: number; fn: () => void; live: boolean }[] = [];
    return {
      schedule(fn: () => void, ms: number) {
        const job = { at: now + ms, fn, live: true };
        jobs.push(job);
        return () => {
          job.live = false;
        };
      },
      tick(ms: number) {
        now += ms;
        for (const j of jobs) {
          if (j.live && j.at <= now) {
            j.live = false;
            j.fn();
          }
        }
      },
    };
  }

  function setup() {
    const c = clock();
    let fired = 0;
    const press = createLongPress({ onFire: () => fired++, schedule: c.schedule });
    return { c, press, fired: () => fired };
  }

  it(`fires after ${LONG_PRESS_MS} ms of holding still`, () => {
    const { c, press, fired } = setup();
    press.down(100, 100);
    c.tick(LONG_PRESS_MS - 1);
    expect(fired()).toBe(0);
    c.tick(1);
    expect(fired()).toBe(1);
  });
  it(`a wobble within ${PRESS_SLOP_PX} px still counts as holding`, () => {
    const { c, press, fired } = setup();
    press.down(100, 100);
    press.move(105, 106); // ~7.8 px
    c.tick(LONG_PRESS_MS);
    expect(fired()).toBe(1);
  });
  it(`moving more than ${PRESS_SLOP_PX} px (a scroll, a swipe) cancels it`, () => {
    const { c, press, fired } = setup();
    press.down(100, 100);
    press.move(100, 109);
    c.tick(LONG_PRESS_MS);
    expect(fired()).toBe(0);
  });
  it('lifting early, a cancel or a scroll cancels it', () => {
    const { c, press, fired } = setup();
    press.down(100, 100);
    c.tick(300);
    press.end();
    c.tick(LONG_PRESS_MS);
    expect(fired()).toBe(0);
  });
  it('the click after a press that opened the menu is swallowed once', () => {
    const { c, press } = setup();
    press.down(100, 100);
    c.tick(LONG_PRESS_MS);
    press.end();
    expect(press.takeFired()).toBe(true);
    expect(press.takeFired()).toBe(false);
  });
  it('a plain tap is not swallowed, nor the next tap after a press whose click never came', () => {
    const { c, press } = setup();
    press.down(100, 100);
    c.tick(100);
    press.end();
    expect(press.takeFired()).toBe(false);
    press.down(100, 100);
    c.tick(LONG_PRESS_MS); // fired, but iOS sent no click
    press.end();
    press.down(100, 100); // the next tap
    press.end();
    expect(press.takeFired()).toBe(false);
  });
});

describe('swipe to reply', () => {
  const at = (startX: number, moves: [number, number][]) =>
    moves.reduce((t, [x, y]) => swipeMove(t, x, y), swipeStart(startX, 300));

  it('waits for the slop before deciding', () => {
    const t = at(100, [[106, 300]]);
    expect(t.phase).toBe('pending');
    expect(swipeOffset(t)).toBe(0);
  });
  it('a sideways drag to the right tracks, follows the finger and arms at 60 px', () => {
    let t = at(100, [[130, 304]]);
    expect(t.phase).toBe('tracking');
    expect(swipeOffset(t)).toBe(30);
    expect(swipeArmed(t)).toBe(false);
    t = swipeMove(t, 161, 305);
    expect(swipeArmed(t)).toBe(true);
  });
  it(`never moves the bubble more than ${SWIPE_MAX_PX} px, nor to the left`, () => {
    expect(swipeOffset(at(100, [[20, 300], [300, 300]]))).toBe(0); // went left first: ignored
    expect(swipeOffset(at(100, [[120, 300], [300, 300]]))).toBe(SWIPE_MAX_PX);
    expect(swipeOffset(at(100, [[120, 300], [90, 300]]))).toBe(0);
  });
  it('a vertical drag is a scroll: ignored for good, even if it turns sideways', () => {
    const t = at(100, [[102, 320], [200, 320]]);
    expect(t.phase).toBe('ignored');
    expect(swipeOffset(t)).toBe(0);
    expect(swipeArmed(t)).toBe(false);
  });
  it('a start within 24 px of the left edge (iOS back) never replies', () => {
    for (const x of [0, 10, 23]) {
      const t = at(x, [[x + 30, 300], [x + 90, 300]]);
      expect(t.phase).toBe('ignored');
      expect(swipeArmed(t)).toBe(false);
    }
    expect(at(24, [[54, 300], [100, 300]]).phase).toBe('tracking');
  });
  it('drifting too far up or down before letting go disarms it', () => {
    const t = at(100, [[130, 300], [170, 380]]);
    expect(swipeArmed(t)).toBe(false);
  });
});

describe('roving tab stop', () => {
  it('moves one message at a time without wrapping, Home and End jump to the ends', () => {
    expect(rovingTarget('ArrowUp', 3, 5)).toBe(2);
    expect(rovingTarget('ArrowUp', 0, 5)).toBe(0);
    expect(rovingTarget('ArrowDown', 3, 5)).toBe(4);
    expect(rovingTarget('ArrowDown', 4, 5)).toBe(4);
    expect(rovingTarget('Home', 3, 5)).toBe(0);
    expect(rovingTarget('End', 1, 5)).toBe(4);
  });
  it('ignores other keys and empty lists', () => {
    expect(rovingTarget('Enter', 1, 5)).toBeNull();
    expect(rovingTarget('ArrowLeft', 1, 5)).toBeNull();
    expect(rovingTarget('ArrowUp', 0, 0)).toBeNull();
  });
  it('the stop is the last focused message, else the latest', () => {
    expect(rovingStop(['a', 'b', 'c'], 'b')).toBe('b');
    expect(rovingStop(['a', 'b', 'c'], null)).toBe('c');
    expect(rovingStop(['a', 'b', 'c'], 'gone')).toBe('c');
    expect(rovingStop([], null)).toBeNull();
  });
});

describe('otherRoomToast', () => {
  const message = (over: Partial<Message> = {}): Message => ({
    id: 'm1',
    roomId: 'r2',
    seq: 7,
    senderId: 'peer',
    type: 'text',
    text: 'ไปกินข้าวกัน',
    entities: [],
    attachmentIds: [],
    replyToId: null,
    forwardedFrom: null,
    threadId: null,
    flags: 0,
    linkPreview: null,
    createdAt: 1,
    editedAt: null,
    deletedAt: null,
    ...over,
  });
  const created = (over: Partial<Message> = {}): RoomEvent => ({ cursor: 9, kind: 'message.created', message: message(over) });
  const base = {
    events: [created()],
    roomId: 'r2',
    meId: 'me',
    openRoomId: 'r1',
    chatsRootShowing: false,
    room: { notify: 'all' as const },
    visible: true,
  };

  it('toasts a new message from someone else in another room', () => {
    expect(otherRoomToast(base)?.id).toBe('m1');
    expect(otherRoomToast({ ...base, openRoomId: null })?.id).toBe('m1'); // e.g. on the friends tab
  });
  it('not for the room on screen, nor while the chat list shows', () => {
    expect(otherRoomToast({ ...base, openRoomId: 'r2' })).toBeNull();
    expect(otherRoomToast({ ...base, openRoomId: null, chatsRootShowing: true })).toBeNull();
  });
  it('not for my own message from another device', () => {
    expect(otherRoomToast({ ...base, events: [created({ senderId: 'me' })] })).toBeNull();
  });
  it('not for a muted room, or one not in the list yet', () => {
    expect(otherRoomToast({ ...base, room: { notify: 'none' } })).toBeNull();
    expect(otherRoomToast({ ...base, room: undefined })).toBeNull();
  });
  it('not for a catch-up after a reconnect (many events), edits, unsends or receipts', () => {
    expect(otherRoomToast({ ...base, events: [created(), created({ id: 'm2', seq: 8 })] })).toBeNull();
    expect(otherRoomToast({ ...base, events: [{ cursor: 9, kind: 'message.deleted', id: 'm1', deletedAt: 2 }] })).toBeNull();
    expect(otherRoomToast({ ...base, events: [{ cursor: 9, kind: 'member.read', userId: 'peer', seq: 7 }] })).toBeNull();
    expect(otherRoomToast({ ...base, events: [] })).toBeNull();
  });
  it('not while the app is in the background, nor for a message with no text', () => {
    expect(otherRoomToast({ ...base, visible: false })).toBeNull();
    expect(otherRoomToast({ ...base, events: [created({ text: null })] })).toBeNull();
  });
});
