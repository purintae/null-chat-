import { describe, expect, it } from 'vitest';
import { downSince } from '@/client/lib/connection';
import { badgeCount, chatRowLabel, previewText, roomPreview, totalUnread, withNotify } from '@/client/lib/roomPreview';
import { applyEvents, emptyRoom } from '@/client/store';
import type { Message, RoomSummary } from '@/shared/protocol';

const msg = (over: Partial<Message> = {}): Message => ({
  id: 'm1', roomId: 'r1', seq: 1, senderId: 'u2', type: 'text', text: 'สวัสดี', entities: [], attachmentIds: [], attachments: [],
  replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: 1, editedAt: null, deletedAt: null,
  ...over,
});
const summary = (id: string, unread: number, over: Partial<RoomSummary> = {}): RoomSummary => ({
  id, kind: 'direct', peer: null, lastCursor: 0, lastMessage: null, unread, canSend: true, notify: 'all', blockedByMe: false, members: [],
  ...over,
});

describe('previewText', () => {
  it('a room with no messages invites a hello', () => expect(previewText(null, 'me')).toBe('ยังไม่มีข้อความ ทักทายกันได้เลย'));
  it("the peer's message as it is", () => expect(previewText(msg(), 'me')).toBe('สวัสดี'));
  it('my message starts with "คุณ: "', () => expect(previewText(msg({ senderId: 'me' }), 'me')).toBe('คุณ: สวัสดี'));
  it('an unsent message, mine or theirs, says so without its text', () => {
    expect(previewText(msg({ deletedAt: 5 }), 'me')).toBe('ยกเลิกข้อความแล้ว');
    expect(previewText(msg({ senderId: 'me', deletedAt: 5, text: null }), 'me')).toBe('ยกเลิกข้อความแล้ว');
  });
  it('folds line breaks and runs of spaces into one line', () =>
    expect(previewText(msg({ text: '  บรรทัดแรก\n\n  บรรทัดสอง  ' }), 'me')).toBe('บรรทัดแรก บรรทัดสอง'));
});

describe('totalUnread', () => {
  it('is 0 before the list loads', () => expect(totalUnread(null, {}, 'me')).toBe(0));
  it('sums the server counts of rooms that are not loaded, muted ones included', () =>
    expect(totalUnread([summary('a', 2), summary('b', 0), summary('c', 120, { notify: 'none' })], {}, 'me')).toBe(122));
  it('uses the live count of a loaded room', () => {
    const live = applyEvents(emptyRoom(), [
      { cursor: 1, kind: 'message.created', message: msg({ id: 'x', seq: 1 }) },
      { cursor: 2, kind: 'message.created', message: msg({ id: 'y', seq: 2 }) },
      { cursor: 3, kind: 'member.read', userId: 'me', seq: 1 },
    ]);
    expect(totalUnread([summary('a', 9), summary('b', 3)], { a: live }, 'me')).toBe(1 + 3);
  });
});

describe('roomPreview', () => {
  // A room as the device's cache held it at start: 1..3, all read.
  const cachedRoom = () =>
    applyEvents(emptyRoom(), [
      { cursor: 1, kind: 'message.created', message: msg({ id: 'x', seq: 1 }) },
      { cursor: 2, kind: 'message.created', message: msg({ id: 'y', seq: 2 }) },
      { cursor: 3, kind: 'message.created', message: msg({ id: 'z', seq: 3, text: 'เก่า' }) },
      { cursor: 4, kind: 'member.read', userId: 'me', seq: 3 },
    ]);
  const fresher = msg({ id: 'w', seq: 6, text: 'ใหม่กว่า' });

  it('a list fresher than the loaded room (before its catch-up) wins: its last message and its unread count', () => {
    const list = [summary('a', 2, { lastCursor: 6, lastMessage: fresher })];
    expect(roomPreview(list[0]!, cachedRoom(), 'me')).toEqual({ lastMessage: fresher, unread: 2 });
    expect(totalUnread(list, { a: cachedRoom() }, 'me')).toBe(2);
    expect(badgeCount(list, { a: cachedRoom() }, 'me')).toBe(2);
  });

  it('the loaded room wins once it has caught up with the list (or gone past it)', () => {
    const state = cachedRoom();
    for (const lastCursor of [4, 3]) {
      const preview = roomPreview(summary('a', 2, { lastCursor, lastMessage: fresher }), state, 'me');
      expect(preview.unread).toBe(0);
      expect(preview.lastMessage?.text).toBe('เก่า');
    }
  });
});

describe('withNotify', () => {
  it('changes only that room and keeps the others as they were', () => {
    const list = [summary('a', 0), summary('b', 0)];
    const next = withNotify(list, 'b', 'none');
    expect(next.map((r) => r.notify)).toEqual(['all', 'none']);
    expect(next[0]).toBe(list[0]);
    expect(withNotify(list, 'a', 'all')[0]).toBe(list[0]);
  });
});

describe('chatRowLabel', () => {
  const row = { name: 'Mint Chanida', online: false, unread: 0, preview: 'สวัสดี', time: '13:26', muted: false };
  it('says the name, the last message and the time', () => expect(chatRowLabel(row)).toBe('Mint Chanida, สวัสดี, 13:26'));
  it('adds online, the unread count (the real number) and muted', () =>
    expect(chatRowLabel({ ...row, online: true, unread: 120, muted: true })).toBe(
      'Mint Chanida, ออนไลน์, ยังไม่อ่าน 120 ข้อความ, สวัสดี, 13:26, ปิดแจ้งเตือนอยู่',
    ));
  it('leaves out an empty time (a room with no messages)', () =>
    expect(chatRowLabel({ ...row, preview: 'ยังไม่มีข้อความ ทักทายกันได้เลย', time: '' })).toBe('Mint Chanida, ยังไม่มีข้อความ ทักทายกันได้เลย'));
});

describe('downSince', () => {
  it('starts counting when the socket is first seen down', () => {
    expect(downSince(null, 'connecting', 100)).toBe(100);
    expect(downSince(null, 'closed', 100)).toBe(100);
  });
  it('keeps the first moment while it stays down, through closed and connecting', () => {
    expect(downSince(100, 'closed', 500)).toBe(100);
    expect(downSince(100, 'connecting', 900)).toBe(100);
  });
  it('clears once it opens', () => expect(downSince(100, 'open', 900)).toBeNull());
});
