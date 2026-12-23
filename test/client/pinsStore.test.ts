import { expect, it } from 'vitest';
import type { Message, PinRef, RoomEvent, RoomPins } from '@/shared/protocol';
import { applyEvents, emptyRoom, loadInitial, mergeMessages, pinnedMessage, pinsNeedLoad, reconcilePins, resetRoom, type RoomState } from '@/client/store';

const msg = (seq: number, over: Partial<Message> = {}): Message => ({
  id: `m${seq}`, roomId: 'r', seq, senderId: 'bo', type: 'text', text: `text ${seq}`, entities: [], attachmentIds: [], attachments: [],
  replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: seq, editedAt: null, deletedAt: null, ...over,
});
const ref = (seq: number): PinRef => ({ messageId: `m${seq}`, seq, by: 'bo', at: seq });
const answer = (version: number, ...messages: Message[]): RoomPins => ({ version, pins: messages.map((m) => ref(m.seq)), messages });
const pinEvent = (cursor: number, seqs: number[], actor = 'bo'): RoomEvent => ({ cursor, kind: 'room.pins', pins: seqs.map(ref), actor });
/** A room holding messages 8 to 10, at cursor 10; its pins are not known. */
const loaded = (): RoomState => loadInitial(emptyRoom(), { cursor: 10, messages: [msg(8), msg(9), msg(10)] });
const pinIds = (s: RoomState) => s.pins?.items.map((p) => p.messageId);

it('room.pins replaces the whole set and copies what is loaded', () => {
  const before = loaded();
  expect(pinsNeedLoad(before)).toBe(true);
  const s = applyEvents(before, [pinEvent(11, [9, 10])]);
  expect(pinIds(s)).toEqual(['m9', 'm10']);
  expect(s.pins).toMatchObject({ version: 11, copies: { m9: { text: 'text 9' }, m10: { text: 'text 10' } } });
  expect(pinsNeedLoad(s)).toBe(false);
  const next = applyEvents(s, [pinEvent(12, [10, 2])]);
  expect(pinIds(next)).toEqual(['m10', 'm2']);
  expect(Object.keys(next.pins!.copies)).toEqual(['m10']);
  // m2 is older than what this device holds: its content has to be asked for, and never joins the list.
  expect(pinnedMessage(next, 'm2')).toBeUndefined();
  expect(pinsNeedLoad(next)).toBe(true);
  const filled = reconcilePins(next, answer(12, msg(10), msg(2)));
  expect(pinnedMessage(filled, 'm2')?.text).toBe('text 2');
  expect(pinsNeedLoad(filled)).toBe(false);
  expect(filled.order).toEqual(before.order);
  expect(filled.messages.size).toBe(3);
  expect(filled.cursor).toBe(12);
});

it('an older API answer never brings back a pin, but fills in content that is missing', () => {
  const s = applyEvents(loaded(), [pinEvent(11, [2, 3])]);
  const late = reconcilePins(s, answer(5, msg(1), msg(2)));
  expect(pinIds(late)).toEqual(['m2', 'm3']);
  expect(late.pins!.version).toBe(11);
  expect(Object.keys(late.pins!.copies)).toEqual(['m2']);
});

it('an API answer newer than the events seen so far stands when those events arrive', () => {
  const s = reconcilePins(loaded(), answer(13, msg(9)));
  const after = applyEvents(s, [pinEvent(11, [8]), pinEvent(12, []), pinEvent(13, [9])]);
  expect(pinIds(after)).toEqual(['m9']);
  expect(after.cursor).toBe(13);
});

it('an answer from before an unsend drops the unsent pin', () => {
  const deleted: RoomEvent = { cursor: 12, kind: 'message.deleted', id: 'm2', deletedAt: 99 };
  // The pins were known: the unsend already took it away.
  const known = applyEvents(reconcilePins(loaded(), answer(5, msg(2), msg(9))), [pinEvent(11, [2, 9]), deleted]);
  // They were not: the unsend is only buffered, as for any message that is not in memory.
  const unknown = applyEvents(loaded(), [{ cursor: 11, kind: 'member.read', userId: 'bo', seq: 9 }, deleted]);
  expect(unknown.pins).toBeUndefined();
  for (const s of [known, unknown]) {
    const late = reconcilePins(s, answer(11, msg(2), msg(9)));
    expect(pinIds(late)).toEqual(['m9']);
    expect(JSON.stringify(late.pins)).not.toContain('text 2');
  }
  // One that is loaded and known to be unsent.
  const gone = applyEvents(loaded(), [{ cursor: 11, kind: 'message.deleted', id: 'm9', deletedAt: 99 }]);
  expect(pinIds(reconcilePins(gone, answer(10, msg(9), msg(10))))).toEqual(['m10']);
});

it('edits, previews and unsends reach a pinned message that is not loaded', () => {
  const card = { url: 'https://example.com', title: 'Title', description: null, siteName: null, image: null };
  let s = reconcilePins(loaded(), answer(5, msg(2), msg(9)));
  s = applyEvents(s, [
    { cursor: 11, kind: 'message.edited', id: 'm2', text: 'a new plan', entities: [], editedAt: 50 },
    { cursor: 12, kind: 'message.preview', id: 'm2', preview: card },
  ]);
  expect(pinnedMessage(s, 'm2')).toMatchObject({ text: 'a new plan', editedAt: 50, linkPreview: card });
  s = applyEvents(s, [{ cursor: 13, kind: 'message.deleted', id: 'm2', deletedAt: 99 }]);
  expect(pinIds(s)).toEqual(['m9']);
  expect(s.pins!.version).toBe(13);
  expect(JSON.stringify(s.pins)).not.toContain('a new plan');
  // An unsend of a message that is not pinned leaves the pins alone.
  const same = applyEvents(s, [{ cursor: 14, kind: 'message.deleted', id: 'm10', deletedAt: 99 }]);
  expect(same.pins).toBe(s.pins);
});

it('an edit that came before the API answer is kept, and stays buffered for history', () => {
  const s = applyEvents(loaded(), [{ cursor: 11, kind: 'message.edited', id: 'm2', text: 'newer', entities: [], editedAt: 50 }]);
  const after = reconcilePins(s, answer(5, msg(2)));
  expect(pinnedMessage(after, 'm2')?.text).toBe('newer');
  expect(after.pendingOps.m2?.edit?.text).toBe('newer');
  expect(mergeMessages(after, [msg(2)]).messages.get('m2')?.text).toBe('newer');
});

it('a later answer never undoes a newer edit of a copy', () => {
  let s = reconcilePins(loaded(), answer(5, msg(2)));
  s = applyEvents(s, [{ cursor: 11, kind: 'message.edited', id: 'm2', text: 'newer', entities: [], editedAt: 50 }]);
  expect(pinnedMessage(reconcilePins(s, answer(5, msg(2))), 'm2')?.text).toBe('newer');
});

it('reset forgets pins and their version', () => {
  const s = resetRoom(applyEvents(loaded(), [pinEvent(11, [9])]));
  expect(s.pins).toBeUndefined();
  // A restored room starts again below the version this device had.
  expect(pinIds(reconcilePins(s, answer(3, msg(1))))).toEqual(['m1']);
  // Loading history again keeps pins that are already known.
  const known = reconcilePins(s, answer(3, msg(1)));
  expect(loadInitial(known, { cursor: 20, messages: [msg(20)] }).pins).toBe(known.pins);
});

it('only a live frame records who changed what', () => {
  let s = reconcilePins(loaded(), answer(5));
  expect(s.pins!.change).toBeUndefined();
  s = applyEvents(s, [pinEvent(11, [8])]);
  expect(s.pins!.change).toEqual({ cursor: 11, actor: 'bo', kind: 'pin' });
  s = applyEvents(s, [pinEvent(12, [9], 'me')]);
  expect(s.pins!.change).toEqual({ cursor: 12, actor: 'me', kind: 'swap' });
  s = applyEvents(s, [pinEvent(13, [])]);
  expect(s.pins!.change).toEqual({ cursor: 13, actor: 'bo', kind: 'unpin' });
  // Catching up: several events in one frame.
  s = applyEvents(s, [pinEvent(14, [8]), pinEvent(15, [8, 9])]);
  expect(s.pins!.change).toBeUndefined();
});
