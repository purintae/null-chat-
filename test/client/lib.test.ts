import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lastStatusId, messageStatus, peerCursors, statusText } from '@/client/lib/messageStatus';
import { GROUP_GAP_MS, buildTimeline, dateLabel, firstUnreadSeq } from '@/client/lib/timeline';
import { roomPreview } from '@/client/lib/roomPreview';
import { addPending, applyEvents, emptyRoom } from '@/client/store';
import type { RoomSummary } from '@/shared/protocol';
import { createMaxBatcher, createThrottle, resendFrames } from '@/client/lib/rate';
import { peerDisplayName } from '@/client/copy';

describe('messageStatus', () => {
  const peer = { lastReadSeq: 5, lastDeliveredSeq: 8 };
  it('local state wins', () => {
    expect(messageStatus({ status: 'sending', seq: 0, deletedAt: null }, peer)).toBe('sending');
    expect(messageStatus({ status: 'failed', seq: 0, deletedAt: null }, peer)).toBe('failed');
  });
  it('compares seq with the peer cursors', () => {
    expect(messageStatus({ status: 'sent', seq: 5, deletedAt: null }, peer)).toBe('read');
    expect(messageStatus({ status: 'sent', seq: 6, deletedAt: null }, peer)).toBe('delivered');
    expect(messageStatus({ status: 'sent', seq: 8, deletedAt: null }, peer)).toBe('delivered');
    expect(messageStatus({ status: 'sent', seq: 9, deletedAt: null }, peer)).toBe('sent');
  });
  it('an unsent (tombstoned) message shows no status', () => {
    expect(messageStatus({ status: 'sent', seq: 5, deletedAt: 123 }, peer)).toBeNull();
  });
  it('uses the exact Thai strings', () => {
    expect([statusText.sending, statusText.sent, statusText.delivered, statusText.read]).toEqual([
      'กำลังส่ง',
      'ส่งแล้ว',
      'ถึงแล้ว',
      'อ่านแล้ว',
    ]);
  });
  it('peerCursors ignores me and is zero without peers', () => {
    expect(peerCursors({ me: { lastReadSeq: 9, lastDeliveredSeq: 9 } }, 'me')).toEqual({ lastReadSeq: 0, lastDeliveredSeq: 0 });
    expect(
      peerCursors({ me: { lastReadSeq: 9, lastDeliveredSeq: 9 }, u2: { lastReadSeq: 2, lastDeliveredSeq: 4 } }, 'me'),
    ).toEqual({ lastReadSeq: 2, lastDeliveredSeq: 4 });
  });
});

describe('timeline', () => {
  const at = (y: number, mo: number, d: number, h = 12) => new Date(y, mo - 1, d, h).getTime();
  const now = at(2026, 12, 11);
  const row = (id: string, seq: number, createdAt: number, senderId = 'u2') => ({
    id,
    seq,
    senderId,
    createdAt,
    status: 'sent' as const,
  });

  it('labels today and yesterday', () => {
    expect(dateLabel(at(2026, 12, 11, 1), now)).toBe('วันนี้');
    expect(dateLabel(at(2026, 12, 10, 23), now)).toBe('เมื่อวาน');
    expect(dateLabel(at(2026, 12, 1), now)).not.toBe('วันนี้');
  });

  it('inserts one date separator per day', () => {
    const items = buildTimeline(
      [row('a', 1, at(2026, 12, 10)), row('b', 2, at(2026, 12, 10, 18)), row('c', 3, at(2026, 12, 11))],
      { now, firstUnreadSeq: null },
    );
    expect(items.map((i) => i.kind)).toEqual(['date', 'message', 'message', 'date', 'message']);
    expect(items[0]).toMatchObject({ label: 'เมื่อวาน' });
    expect(items[3]).toMatchObject({ label: 'วันนี้' });
  });

  it('puts the unread divider before the first unread message only', () => {
    const msgs = [row('a', 1, now), row('b', 2, now), row('c', 3, now)];
    const items = buildTimeline(msgs, { now, firstUnreadSeq: 2 });
    expect(items.map((i) => i.kind)).toEqual(['date', 'message', 'unread', 'message', 'message']);
    expect(buildTimeline(msgs, { now, firstUnreadSeq: null }).some((i) => i.kind === 'unread')).toBe(false);
  });

  it('firstUnreadSeq skips my messages, read ones and unconfirmed ones', () => {
    const msgs = [
      row('a', 1, now),
      row('b', 2, now, 'me'),
      row('c', 3, now),
      { ...row('d', 0, now), status: 'sending' as unknown as 'sent' },
      row('e', 4, now),
    ];
    expect(firstUnreadSeq(msgs, 'me', 1)).toBe(3);
    expect(firstUnreadSeq(msgs, 'me', 4)).toBeNull();
    expect(firstUnreadSeq([], 'me', 0)).toBeNull();
  });
});

describe('timeline groupStart', () => {
  const day = new Date(2026, 11, 11, 12, 0).getTime();
  const now = day;
  const row = (id: string, seq: number, createdAt: number, senderId = 'u2') => ({
    id, seq, senderId, createdAt, status: 'sent' as const,
  });
  const starts = (items: ReturnType<typeof buildTimeline>) =>
    items.filter((i) => i.kind === 'message').map((i) => (i as { groupStart: boolean }).groupStart);

  it('exports a 5 minute gap', () => expect(GROUP_GAP_MS).toBe(300000));
  it('same sender within 4 min continues the group, 6 min starts a new one', () => {
    const items = buildTimeline(
      [row('a', 1, day), row('b', 2, day + 4 * 60_000), row('c', 3, day + 4 * 60_000 + 6 * 60_000)],
      { now, firstUnreadSeq: null },
    );
    expect(starts(items)).toEqual([true, false, true]);
  });
  it('exactly the gap stays grouped, one ms more starts a new group', () => {
    const items = buildTimeline(
      [row('a', 1, day), row('b', 2, day + GROUP_GAP_MS), row('c', 3, day + 2 * GROUP_GAP_MS + 1)],
      { now, firstUnreadSeq: null },
    );
    expect(starts(items)).toEqual([true, false, true]);
  });
  it('a different sender starts a group', () => {
    const items = buildTimeline([row('a', 1, day), row('b', 2, day + 1000, 'me')], { now, firstUnreadSeq: null });
    expect(starts(items)).toEqual([true, true]);
  });
  it('the first message after a date separator starts a group', () => {
    const items = buildTimeline([row('a', 1, day - 86_400_000 + 60_000), row('b', 2, day)], { now, firstUnreadSeq: null });
    expect(starts(items)).toEqual([true, true]);
  });
  it('the first message after the unread divider starts a group', () => {
    const items = buildTimeline([row('a', 1, day), row('b', 2, day + 1000)], { now, firstUnreadSeq: 2 });
    expect(starts(items)).toEqual([true, true]);
  });
});

describe('lastStatusId', () => {
  const m = (id: string, senderId: string, deletedAt: number | null = null) => ({ id, senderId, deletedAt });
  it('is the latest of my messages that is not unsent', () => {
    expect(lastStatusId([m('a', 'me'), m('b', 'me'), m('c', 'u2'), m('d', 'me', 5)], 'me')).toBe('b');
  });
  it('is null when I have none', () => {
    expect(lastStatusId([m('a', 'u2'), m('b', 'me', 1)], 'me')).toBeNull();
    expect(lastStatusId([], 'me')).toBeNull();
  });
});

describe('rate helpers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('typing throttle allows one call per 3 s', () => {
    const t = createThrottle(3000);
    expect(t()).toBe(true);
    vi.advanceTimersByTime(2999);
    expect(t()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(t()).toBe(true);
  });

  it('batcher flushes at once when idle, then at most once a second with the max value', () => {
    const flush = vi.fn();
    const b = createMaxBatcher(1000, flush);
    b.push(3);
    expect(flush).toHaveBeenCalledWith(3);
    b.push(4);
    b.push(7);
    b.push(5);
    expect(flush).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(999);
    expect(flush).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(flush).toHaveBeenCalledTimes(2);
    expect(flush).toHaveBeenLastCalledWith(7);
  });

  it('cancel drops the pending value', () => {
    const flush = vi.fn();
    const b = createMaxBatcher(1000, flush);
    b.push(1);
    b.push(2);
    b.cancel();
    vi.advanceTimersByTime(2000);
    expect(flush).toHaveBeenCalledTimes(1);
  });
});

describe('roomPreview', () => {
  const summary = { id: 'r1', unread: 4, lastMessage: null } as unknown as RoomSummary;
  const msg = (id: string, seq: number, senderId: string) => ({
    id, roomId: 'r1', seq, senderId, type: 'text' as const, text: id, entities: [], attachmentIds: [], attachments: [],
    replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: seq, editedAt: null, deletedAt: null,
  });
  it('uses the summary for a room that is not loaded', () => {
    expect(roomPreview(summary, undefined, 'me').unread).toBe(4);
  });
  it('derives unread from a loaded room and drops it once I have read', () => {
    let s = applyEvents(emptyRoom(), [
      { cursor: 1, kind: 'message.created', message: msg('a', 1, 'u2') },
      { cursor: 2, kind: 'message.created', message: msg('b', 2, 'me') },
      { cursor: 3, kind: 'message.created', message: msg('c', 3, 'u2') },
    ]);
    s = addPending(s, { id: 'p', roomId: 'r1', senderId: 'me', text: 'hi' });
    const before = roomPreview(summary, s, 'me');
    expect(before.unread).toBe(2);
    expect(before.lastMessage?.text).toBe('hi');
    s = applyEvents(s, [{ cursor: 4, kind: 'member.read', userId: 'me', seq: 3 }]);
    expect(roomPreview(summary, s, 'me').unread).toBe(0);
  });
});

describe('resendFrames', () => {
  it('re-sends read for every room, not just the open one, plus delivered', () => {
    expect(resendFrames({ a: 5, b: 2 }, { a: 4, c: 9 })).toEqual([
      { t: 'delivered', roomId: 'a', seq: 5 },
      { t: 'delivered', roomId: 'b', seq: 2 },
      { t: 'read', roomId: 'a', seq: 4 },
      { t: 'read', roomId: 'c', seq: 9 },
    ]);
  });
  it('sends nothing when empty', () => {
    expect(resendFrames({}, {})).toEqual([]);
  });
});

describe('peerDisplayName', () => {
  it('shows the profile name, or "บัญชีที่ถูกลบ" for a deleted account (no user row)', () => {
    const peer = { userId: 'u2', username: 'bob-abcdef', profileName: 'Bob', online: false, roomId: 'r1' };
    expect(peerDisplayName(peer)).toBe('Bob');
    expect(peerDisplayName({ ...peer, username: '', profileName: '' })).toBe('บัญชีที่ถูกลบ');
  });
});
