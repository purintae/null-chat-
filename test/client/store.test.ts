import { describe, expect, it } from 'vitest';
import type { LinkPreview } from '@/shared/files';
import { SILENT, type Message, type RoomEvent } from '@/shared/protocol';
import {
  addPending,
  applyEvents,
  emptyRoom,
  loadInitial,
  markAcked,
  markFailed,
  mergeMessages,
  releasedPreviewUrls,
  removePending,
  resetRoom,
  type LocalAttachment,
} from '@/client/store';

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
    attachments: [],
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
const card: LinkPreview = { url: 'https://example.com/', title: 'T', description: null, siteName: 'Example', image: null };
const preview = (cursor: number, id: string, p: LinkPreview | null): RoomEvent => ({ cursor, kind: 'message.preview', id, preview: p });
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

  it('a silent pending message carries the SILENT bit, an ordinary one none', () => {
    let s = addPending(emptyRoom(), { id: 'p1', roomId: 'r1', senderId: 'u1', text: 'hi', silent: true });
    s = addPending(s, { id: 'p2', roomId: 'r1', senderId: 'u1', text: 'yo' });
    expect(s.messages.get('p1')?.flags).toBe(SILENT);
    expect(s.messages.get('p2')?.flags).toBe(0);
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
    expect(s2.stale).toBe(true); // 5 was seen but dropped
    expect(applyEvents(s2, [created(5, msg('e', 5))]).stale).toBe(false);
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

  describe('stale tracking (seen)', () => {
    it('[6] then [5] stays stale; [6] again recovers', () => {
      let s = applyEvents(emptyRoom(), [created(1, msg('a', 1)), created(2, msg('b', 2)), created(3, msg('c', 3)), created(4, msg('d', 4))]);
      s = applyEvents(s, [created(6, msg('f', 6))]);
      expect(s.stale).toBe(true);
      s = applyEvents(s, [created(5, msg('e', 5))]);
      expect(s.cursor).toBe(5);
      expect(s.seen).toBe(6);
      expect(s.stale).toBe(true);
      s = applyEvents(s, [created(6, msg('f', 6))]);
      expect(s.cursor).toBe(6);
      expect(s.stale).toBe(false);
    });
    it('stale + empty batch stays stale', () => {
      const s = applyEvents(emptyRoom(), [created(3, msg('c', 3))]);
      expect(applyEvents(s, []).stale).toBe(true);
    });
    it('stale + old-only batch stays stale', () => {
      let s = applyEvents(emptyRoom(), [created(1, msg('a', 1))]);
      s = applyEvents(s, [created(5, msg('e', 5))]);
      s = applyEvents(s, [created(1, msg('a', 1))]);
      expect(s.stale).toBe(true);
    });
  });

  describe('no regress', () => {
    it('created never resurrects a deleted message nor reverts a newer edit', () => {
      let s = applyEvents(emptyRoom(), [created(1, msg('a', 1)), { cursor: 2, kind: 'message.deleted', id: 'a', deletedAt: 9 }]);
      s = applyEvents(s, [created(3, msg('a', 1))]);
      expect(s.messages.get('a')?.text).toBeNull();
      let t = mergeMessages(emptyRoom(), [msg('b', 1, { text: 'new', editedAt: 5 })]);
      t = mergeMessages(t, [msg('b', 1, { text: 'old', editedAt: 2 })]);
      expect(t.messages.get('b')?.text).toBe('new');
      t = mergeMessages(t, [msg('b', 1, { text: 'newer', editedAt: 7 })]);
      expect(t.messages.get('b')?.text).toBe('newer');
    });
    it('mergeMessages keeps a tombstone and replaces a local sending copy', () => {
      let s = applyEvents(emptyRoom(), [created(1, msg('a', 1)), { cursor: 2, kind: 'message.deleted', id: 'a', deletedAt: 9 }]);
      s = mergeMessages(s, [msg('a', 1)]);
      expect(s.messages.get('a')?.deletedAt).toBe(9);
      let p = addPending(emptyRoom(), { id: 'p', roomId: 'r1', senderId: 'u1', text: 'x' });
      p = mergeMessages(p, [msg('p', 3, { text: 'x' })]);
      expect(p.messages.get('p')).toMatchObject({ status: 'sent', seq: 3 });
    });
    it('edit/delete for an unknown id is applied when the message arrives', () => {
      let s = applyEvents(emptyRoom(), [{ cursor: 1, kind: 'message.edited', id: 'a', text: 'ed', entities: [], editedAt: 4 }]);
      s = mergeMessages(s, [msg('a', 1)]);
      expect(s.messages.get('a')).toMatchObject({ text: 'ed', editedAt: 4 });
      expect(s.pendingOps.a).toBeUndefined();
      let t = applyEvents(emptyRoom(), [{ cursor: 1, kind: 'message.deleted', id: 'z', deletedAt: 8 }]);
      t = applyEvents(t, [created(2, msg('z', 1))]);
      expect(t.messages.get('z')?.text).toBeNull();
      expect(t.messages.get('z')?.deletedAt).toBe(8);
    });
  });

  describe('link preview', () => {
    it('message.preview sets the card on a known message and advances the cursor', () => {
      let s = applyEvents(emptyRoom(), [created(1, msg('a', 1))]);
      s = applyEvents(s, [preview(2, 'a', card)]);
      expect(s.messages.get('a')?.linkPreview).toEqual(card);
      expect(s.cursor).toBe(2);
    });
    it('a preview that arrives before its message is held and applied when it comes', () => {
      let s = applyEvents(emptyRoom(), [preview(1, 'a', card)]);
      expect(s.pendingOps.a).toEqual({ preview: card });
      s = applyEvents(s, [created(2, msg('a', 1))]);
      expect(s.messages.get('a')?.linkPreview).toEqual(card);
      expect(s.pendingOps.a).toBeUndefined();
      let t = applyEvents(emptyRoom(), [preview(1, 'b', card)]);
      t = mergeMessages(t, [msg('b', 1)]);
      expect(t.messages.get('b')?.linkPreview).toEqual(card);
    });
    it('the last early preview wins, and an early null clears the card', () => {
      let s = applyEvents(emptyRoom(), [preview(1, 'a', card), preview(2, 'a', { ...card, title: 'U' })]);
      s = applyEvents(s, [created(3, msg('a', 1))]);
      expect(s.messages.get('a')?.linkPreview?.title).toBe('U');
      let t = applyEvents(emptyRoom(), [preview(1, 'b', null)]);
      t = applyEvents(t, [created(2, msg('b', 1, { linkPreview: card }))]);
      expect(t.messages.get('b')?.linkPreview).toBeNull();
    });
    it('preview: null removes the card', () => {
      let s = applyEvents(emptyRoom(), [created(1, msg('a', 1, { linkPreview: card }))]);
      s = applyEvents(s, [preview(2, 'a', null)]);
      expect(s.messages.get('a')?.linkPreview).toBeNull();
    });
    it('an unsent message keeps no card, and a late or early preview for it is dropped', () => {
      let s = applyEvents(emptyRoom(), [created(1, msg('a', 1, { linkPreview: card })), { cursor: 2, kind: 'message.deleted', id: 'a', deletedAt: 9 }]);
      expect(s.messages.get('a')?.linkPreview).toBeNull();
      s = applyEvents(s, [preview(3, 'a', card)]);
      expect(s.messages.get('a')?.linkPreview).toBeNull();
      let t = applyEvents(emptyRoom(), [{ cursor: 1, kind: 'message.deleted', id: 'z', deletedAt: 8 }, preview(2, 'z', card)]);
      t = applyEvents(t, [created(3, msg('z', 1))]);
      expect(t.messages.get('z')).toMatchObject({ deletedAt: 8, linkPreview: null });
    });
    it('a stale server copy without a card keeps the applied one; a later edit or a tombstone clears it', () => {
      let s = applyEvents(emptyRoom(), [created(1, msg('a', 1)), preview(2, 'a', card)]);
      s = mergeMessages(s, [msg('a', 1)]);
      expect(s.messages.get('a')?.linkPreview).toEqual(card);
      expect(applyEvents(s, [created(3, msg('a', 1))]).messages.get('a')?.linkPreview).toEqual(card);
      expect(mergeMessages(s, [msg('a', 1, { text: 'new', editedAt: 50 })]).messages.get('a')?.linkPreview).toBeNull();
      expect(mergeMessages(s, [msg('a', 1, { text: null, deletedAt: 60 })]).messages.get('a')?.linkPreview).toBeNull();
    });
    it('a local sending copy takes a preview that came first', () => {
      let s = addPending(emptyRoom(), { id: 'p', roomId: 'r1', senderId: 'u1', text: 'x' });
      s = applyEvents(s, [preview(1, 'p', card)]);
      s = applyEvents(s, [created(2, msg('p', 1, { text: 'x' }))]);
      expect(s.messages.get('p')).toMatchObject({ status: 'sent', linkPreview: card });
    });
  });

  it('resetRoom keeps unsent local messages', () => {
    let s = addPending(emptyRoom(), { id: 'p1', roomId: 'r1', senderId: 'u1', text: 'hi' });
    s = addPending(s, { id: 'p2', roomId: 'r1', senderId: 'u1', text: 'yo' });
    s = markFailed(s, 'p2');
    s = applyEvents(s, [created(1, msg('a', 1)), created(3, msg('c', 3))]);
    s = resetRoom(s);
    expect(s.order).toEqual(['p1', 'p2']);
    expect(s.messages.get('p2')?.status).toBe('failed');
    expect(s).toMatchObject({ cursor: 0, seen: 0, stale: false, pendingOps: {}, members: {} });
  });

  describe('loadInitial', () => {
    it('sets cursor from lastCursor, merges history, and later events stay idempotent', () => {
      let s = loadInitial(emptyRoom(), { cursor: 5, messages: [msg('a', 4), msg('b', 5)] });
      expect(s).toMatchObject({ cursor: 5, seen: 5, stale: false, order: ['a', 'b'] });
      s = applyEvents(s, [created(5, msg('b', 5)), created(6, msg('c', 6))]);
      expect(s.cursor).toBe(6);
      expect(s.order).toEqual(['a', 'b', 'c']);
    });
    it('never lowers cursor/seen and keeps stale when seen is ahead', () => {
      let s = applyEvents(emptyRoom(), [created(9, msg('i', 9))]);
      s = loadInitial(s, { cursor: 5, messages: [] });
      expect(s).toMatchObject({ cursor: 5, seen: 9, stale: true });
    });
  });
});

describe('markAcked', () => {
  it('turns my sending message into sent with the ack seq and time, before its created event', () => {
    let s = applyEvents(emptyRoom(), [created(1, msg('a', 1)), created(2, msg('b', 2))]);
    s = addPending(s, { id: 'p1', roomId: 'r1', senderId: 'u1', text: 'hi' });
    s = addPending(s, { id: 'p2', roomId: 'r1', senderId: 'u1', text: 'next' });
    s = markAcked(s, 'p1', { seq: 3, createdAt: 777 });
    const m = s.messages.get('p1')!;
    expect([m.status, m.seq, m.createdAt]).toEqual(['sent', 3, 777]);
    expect(s.order).toEqual(['a', 'b', 'p1', 'p2']); // still before the unsent one
    expect(s.cursor).toBe(2); // the cursor moves only with events
    // The created event later merges into the same message.
    const after = applyEvents(s, [created(3, msg('p1', 3, { text: 'hi', createdAt: 777 }))]);
    expect(after.messages.size).toBe(4);
    expect(after.messages.get('p1')).toMatchObject({ status: 'sent', seq: 3 });
    expect(after.order).toEqual(['a', 'b', 'p1', 'p2']);
  });

  it('a failed message that is acked late becomes sent; unknown or already sent ids are untouched', () => {
    let s = addPending(emptyRoom(), { id: 'p1', roomId: 'r1', senderId: 'u1', text: 'hi' });
    s = markFailed(s, 'p1');
    s = markAcked(s, 'p1', { seq: 1, createdAt: 5 });
    expect(s.messages.get('p1')?.status).toBe('sent');
    expect(markAcked(s, 'p1', { seq: 9, createdAt: 9 })).toBe(s);
    expect(markAcked(s, 'nope', { seq: 9, createdAt: 9 })).toBe(s);
  });
});

describe('pending messages with local files', () => {
  const la = (url: string | null): LocalAttachment => ({
    localId: 'l1', kind: 'image', mime: 'image/jpeg', size: 5, name: 'a.jpg', width: 1, height: 1, durationMs: null, placeholder: null, previewUrl: url,
  });
  const pending = () => addPending(emptyRoom(), { id: 'm1', roomId: 'r1', senderId: 'u1', text: '', attachments: [la('blob:a'), la(null)] });

  it('shows my own files at once as an attachment message', () => {
    const m = pending().messages.get('m1')!;
    expect(m.type).toBe('attachment');
    expect(m.localAttachments).toHaveLength(2);
    expect(m.attachments).toEqual([]);
  });
  it('releases the preview urls when the server copy replaces the pending one, not at ack', () => {
    const p = pending();
    expect(releasedPreviewUrls(p, markAcked(p, 'm1', { seq: 1, createdAt: 5 }))).toEqual([]);
    const replaced = mergeMessages(p, [msg('m1', 1, { type: 'attachment', text: '' })]);
    expect(replaced.messages.get('m1')!.localAttachments).toBeUndefined();
    expect(releasedPreviewUrls(p, replaced)).toEqual(['blob:a']);
  });
  it('cancel drops a pending message and releases its urls, but never a confirmed one', () => {
    const p = pending();
    const gone = removePending(p, 'm1');
    expect(gone.messages.has('m1')).toBe(false);
    expect(gone.order).toEqual([]);
    expect(releasedPreviewUrls(p, gone)).toEqual(['blob:a']);
    const sent = markAcked(p, 'm1', { seq: 1, createdAt: 5 });
    expect(removePending(sent, 'm1')).toBe(sent);
  });
});
