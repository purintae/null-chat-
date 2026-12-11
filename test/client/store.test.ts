import { describe, expect, it } from 'vitest';
import type { Message, RoomEvent } from '@/shared/protocol';
import { addPending, applyEvents, emptyRoom, markFailed, resetRoom } from '@/client/store';

function msg(id: string, seq: number, over: Partial<Message> = {}): Message {
  return {
    id,
    roomId: 'r1',
    seq,
    senderId: 'u1',
    type: 'text',
    text: `text ${id}`,
    entities: [],
    attachmentIds: [],
    replyToId: null,
    forwardedFrom: null,
    threadId: null,
    flags: 0,
    linkPreview: null,
    createdAt: 1000 + seq,
    editedAt: null,
    deletedAt: null,
    ...over,
  };
}
const created = (cursor: number, m: Message): RoomEvent => ({ cursor, kind: 'message.created', message: m });

describe('store', () => {
  it('applying the same events twice yields the same state', () => {
    const events = [created(1, msg('a', 1)), created(2, msg('b', 2)), { cursor: 3, kind: 'member.read', userId: 'u2', seq: 2 } as RoomEvent];
    const once = applyEvents(emptyRoom(), events);
    const twice = applyEvents(once, events);
    expect(twice).toEqual(once);
    expect(once.cursor).toBe(3);
    expect(once.order).toEqual(['a', 'b']);
    expect(once.members.u2).toEqual({ lastReadSeq: 2, lastDeliveredSeq: 0 });
  });

  it('created event replaces the pending local message with the same id (no duplicate)', () => {
    let s = addPending(emptyRoom(), { id: 'p1', roomId: 'r1', senderId: 'u1', text: 'hi' });
    expect(s.messages.get('p1')?.status).toBe('sending');
    s = applyEvents(s, [created(1, msg('p1', 1, { text: 'hi' }))]);
    expect(s.order).toEqual(['p1']);
    expect(s.messages.size).toBe(1);
    expect(s.messages.get('p1')?.status).toBe('sent');
    expect(s.messages.get('p1')?.seq).toBe(1);
  });

  it('edit then delete leaves a tombstone with no text', () => {
    const s = applyEvents(emptyRoom(), [
      created(1, msg('a', 1)),
      { cursor: 2, kind: 'message.edited', id: 'a', text: 'edited', entities: [], editedAt: 5 },
      { cursor: 3, kind: 'message.deleted', id: 'a', deletedAt: 9 },
    ]);
    const m = s.messages.get('a')!;
    expect(m.text).toBeNull();
    expect(m.deletedAt).toBe(9);
    expect(m.entities).toEqual([]);
    expect(s.order).toEqual(['a']);
  });

  it('events at or below the current cursor are ignored', () => {
    const s1 = applyEvents(emptyRoom(), [created(1, msg('a', 1)), created(2, msg('b', 2))]);
    const s2 = applyEvents(s1, [created(2, msg('zzz', 9)), created(1, msg('yyy', 8))]);
    expect(s2).toEqual(s1);
    expect(s2.messages.has('zzz')).toBe(false);
  });

  it('out-of-order batch applies in cursor order', () => {
    const s = applyEvents(emptyRoom(), [created(2, msg('b', 2)), created(1, msg('a', 1)), created(3, msg('c', 3))]);
    expect(s.cursor).toBe(3);
    expect(s.order).toEqual(['a', 'b', 'c']);
    expect(s.stale).toBe(false);
  });

  it('a batch with a gap applies the contiguous prefix and sets stale', () => {
    const s = applyEvents(emptyRoom(), [created(1, msg('a', 1)), created(2, msg('b', 2)), created(4, msg('d', 4)), created(5, msg('e', 5))]);
    expect(s.cursor).toBe(2);
    expect(s.order).toEqual(['a', 'b']);
    expect(s.stale).toBe(true);
    // the missing event arrives later: gap closes, stale clears
    const s2 = applyEvents(s, [created(3, msg('c', 3)), created(4, msg('d', 4))]);
    expect(s2.cursor).toBe(4);
    expect(s2.stale).toBe(false);
  });

  it('a live event ahead of the catch-up marks the room stale without applying it', () => {
    const s = applyEvents(emptyRoom(), [created(5, msg('e', 5))]);
    expect(s.cursor).toBe(0);
    expect(s.stale).toBe(true);
    expect(s.messages.size).toBe(0);
  });

  it('resetRoom clears everything and the stale flag', () => {
    let s = applyEvents(emptyRoom(), [created(1, msg('a', 1)), { cursor: 2, kind: 'member.read', userId: 'u2', seq: 1 }, created(4, msg('d', 4))]);
    expect(s.stale).toBe(true);
    s = resetRoom(s);
    expect(s).toEqual(emptyRoom());
    expect(s.cursor).toBe(0);
    expect(s.stale).toBe(false);
  });

  it('ack-after-created: late ack handling leaves the sent message intact', () => {
    let s = addPending(emptyRoom(), { id: 'p1', roomId: 'r1', senderId: 'u1', text: 'hi' });
    s = applyEvents(s, [created(1, msg('p1', 1, { text: 'hi' }))]);
    // a nack/markFailed arriving after the server copy must not downgrade it
    expect(markFailed(s, 'p1').messages.get('p1')?.status).toBe('sent');
  });

  it('markFailed marks a sending message failed', () => {
    let s = addPending(emptyRoom(), { id: 'p1', roomId: 'r1', senderId: 'u1', text: 'hi' });
    s = markFailed(s, 'p1');
    expect(s.messages.get('p1')?.status).toBe('failed');
  });

  it('pending messages stay after server messages in order', () => {
    let s = addPending(emptyRoom(), { id: 'p1', roomId: 'r1', senderId: 'u1', text: 'hi' });
    s = applyEvents(s, [created(1, msg('a', 1))]);
    expect(s.order).toEqual(['a', 'p1']);
  });
});
