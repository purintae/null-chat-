import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import type { Message, RoomEvent, RoomSummary } from '@/shared/protocol';
import { roomPreview } from '@/client/lib/roomPreview';
import { openAccountDb } from '@/client/local/db';
import { loadRoomSnapshots, saveRoomSnapshot } from '@/client/local/persist';
import { closeRange, currentCopy, findMessage, growRange, keepQuote, missingQuotes, openRange, shownList, takeQuotes } from '@/client/oldRange';
import { addPending, applyEvents, emptyRoom, loadInitial, markFailed, resetRoom, type RoomState } from '@/client/store';

const msg = (seq: number, over: Partial<Message> = {}): Message => ({
  id: `m${seq}`, roomId: 'r', seq, senderId: 'bo', type: 'text', text: `text ${seq}`, entities: [], attachmentIds: [], attachments: [],
  replyToId: null, forwardedFrom: null, threadId: null, flags: 0, linkPreview: null, createdAt: seq, editedAt: null, deletedAt: null, ...over,
});
const range = (from: number, to: number): Message[] => Array.from({ length: to - from + 1 }, (_, i) => msg(from + i));
const ids = (from: number, to: number) => range(from, to).map((m) => m.id);
/** A room holding its latest messages, 4,941 to 5,000, at cursor 5,000. */
const held = (): RoomState => loadInitial(emptyRoom(), { cursor: 5_000, messages: range(4_941, 5_000) });
/** The same room, gone to message 120: 101 to 150 are shown. */
const far = (): RoomState => openRange(held(), 'm120', range(101, 150), true);
const shown = (s: RoomState) => shownList(s, true);
const at = (s: RoomState, id: string) => shown(s).messages.get(id);
/** Loads on, 50 at a time from the last message shown, until the older stretch reaches the latest messages. */
function readDown(s: RoomState): RoomState {
  for (let pages = 0; s.range && pages < 200; pages++) {
    const last = s.range.messages.get(s.range.order.at(-1)!)!.seq;
    s = growRange(s, range(last, last + 49));
  }
  return s;
}
const card = { url: 'https://example.com', title: 'Title', description: null, siteName: null, image: null };
const edited = (cursor: number, id: string, text: string): RoomEvent => ({ cursor, kind: 'message.edited', id, text, entities: [], editedAt: cursor });
const deleted = (cursor: number, id: string): RoomEvent => ({ cursor, kind: 'message.deleted', id, deletedAt: cursor });

it('a far page is shown by itself; the live list, preview and snapshot do not change', async () => {
  const before = held();
  const s = openRange(before, 'm120', range(101, 150), true);
  expect(s.messages).toBe(before.messages);
  expect(s.order).toBe(before.order);
  expect(s.range).toMatchObject({ target: 'm120', hasOlder: true });
  expect(shownList(s, false)).toMatchObject({ old: true, hasOlder: true, order: ids(101, 150) });
  expect([...shown(s).messages.keys()]).toEqual(ids(101, 150));
  const summary = { lastCursor: 5_000, lastMessage: null, unread: 0 } as unknown as RoomSummary;
  expect(roomPreview(summary, s, 'me')).toEqual(roomPreview(summary, before, 'me'));

  const db = await openAccountDb('A');
  await saveRoomSnapshot(db, 'r', s);
  expect((await loadRoomSnapshots(db)).r!.order).toEqual(ids(4_941, 5_000));
  db.close();

  // Closed, or never opened: the live list itself is shown.
  const closed = closeRange(s);
  expect(closed.range).toBeUndefined();
  expect(shownList(closed, false)).toEqual({ messages: before.messages, order: before.order, old: false, hasOlder: false });
  expect(closeRange(before)).toBe(before);
  // Somewhere else: one stretch at a time.
  expect(shown(openRange(s, 'm320', range(301, 350), true)).order).toEqual(ids(301, 350));
});

it('a page that overlaps the live list joins it at once', () => {
  const s = openRange(far(), 'm4935', range(4_911, 4_960), true);
  expect(s.range).toBeUndefined();
  // Nothing of the stretch it replaced comes along: there is a hole between them.
  expect(s.order).toEqual(ids(4_911, 5_000));
  expect(s.messages.size).toBe(90);
  expect(shown(s).old).toBe(false);
});

it('growing up and down keeps order; reaching the live list joins, with nothing missing', () => {
  let s = growRange(far(), range(51, 100), false);
  expect(shown(s)).toMatchObject({ old: true, hasOlder: false, order: ids(51, 150) });
  s = growRange(s, range(150, 199));
  expect(shown(s)).toMatchObject({ old: true, hasOlder: false, order: ids(51, 199) });
  // Up to the message just before the live list is not there yet: nothing says that none is between them.
  s = growRange(s, range(199, 4_940));
  expect(s.range).toBeDefined();
  s = readDown(s);
  expect(s.range).toBeUndefined();
  expect(s.order).toEqual(ids(51, 5_000));
  expect(s.messages.size).toBe(4_950);
  // A page that comes after the stretch was left goes nowhere.
  expect(growRange(s, range(1, 50))).toBe(s);
});

it('join does not depend on seq being consecutive', () => {
  const live = loadInitial(emptyRoom(), { cursor: 40, messages: [msg(17), msg(23), msg(40)] });
  const apart = openRange(live, 'm10', [msg(3), msg(10), msg(16)], false);
  expect(apart.range).toBeDefined();
  const s = openRange(live, 'm13', [msg(10), msg(13), msg(17)], false);
  expect(s.range).toBeUndefined();
  expect(s.order).toEqual(['m10', 'm13', 'm17', 'm23', 'm40']);
});

it('a message of mine that is not confirmed is neither shown in it nor a reason to join', () => {
  let s = addPending(held(), { id: 'm130', roomId: 'r', senderId: 'me', text: 'waiting' });
  s = openRange(markFailed(s, 'm130'), 'm120', range(101, 150), true);
  expect(shown(s).order).toEqual(ids(101, 150));
  expect(at(s, 'm130')).toMatchObject({ status: 'sent', text: 'text 130' });
  expect(s.messages.get('m130')!.status).toBe('failed');
  expect(findMessage(s, 'm130')).toBe(s.messages.get('m130'));
  s = readDown(s);
  expect(s.order).toEqual(ids(101, 5_000));
  expect(s.messages.get('m130')!.status).toBe('sent');
});

it('an edit, unsend, reaction and card that come while it is open show in it', () => {
  const before = far();
  const s = applyEvents(before, [
    edited(5_001, 'm101', 'a new plan'),
    deleted(5_002, 'm102'),
    { cursor: 5_003, kind: 'message.reaction', id: 'm103', change: { actor: 'bo', emoji: '👍', active: true, at: 1 } },
    { cursor: 5_004, kind: 'message.preview', id: 'm104', preview: card },
  ]);
  const check = (get: (id: string) => unknown) => {
    expect(get('m101')).toMatchObject({ text: 'a new plan', editedAt: 5_001 });
    expect(get('m102')).toMatchObject({ text: null, deletedAt: 5_002 });
    expect(get('m103')).toMatchObject({ reactions: { version: 5_003, items: [{ userId: 'bo', emoji: '👍' }] } });
    expect(get('m104')).toMatchObject({ linkPreview: card });
  };
  check((id) => at(s, id));
  check((id) => findMessage(s, id));
  // Reading uses nothing up: a page that overlaps, and joining, still find the changes.
  const joined = readDown(growRange(s, range(51, 104), true));
  check((id) => joined.messages.get(id));
  expect(joined.pendingOps).toEqual({});
  // What did not change is the same object, so its row is not drawn again.
  expect(at(s, 'm110')).toBe(at(before, 'm110'));
});

it('what catching up brings into the live list keeps changing in the range', () => {
  // Opened before the room had caught up: its messages then come as events, and their changes no longer wait.
  let s = openRange(loadInitial(emptyRoom(), { cursor: 100, messages: range(51, 100) }), 'm120', range(111, 130), true);
  s = applyEvents(s, [edited(101, 'm111', 'early')]);
  s = applyEvents(s, range(102, 130).map((message): RoomEvent => ({ cursor: message.seq, kind: 'message.created', message })));
  expect(at(s, 'm111')?.text).toBe('early');
  s = applyEvents(s, [edited(131, 'm120', 'late'), deleted(132, 'm121')]);
  expect(at(s, 'm120')?.text).toBe('late');
  expect(at(s, 'm121')?.text).toBeNull();
});

it('a page or quote that comes after the unsend brings no words back', () => {
  const s = applyEvents(held(), [deleted(5_001, 'm120'), deleted(5_002, 'm170'), deleted(5_003, 'm4950')]);
  const opened = openRange(s, 'm120', range(101, 150), true);
  expect(at(opened, 'm120')).toMatchObject({ text: null, deletedAt: 5_001 });
  const grown = growRange(opened, range(150, 199));
  expect(at(grown, 'm170')).toMatchObject({ text: null, deletedAt: 5_002 });
  expect(readDown(grown).messages.get('m120')).toMatchObject({ text: null, deletedAt: 5_001 });
  expect(findMessage(takeQuotes(s, ['m120'], [msg(120)]), 'm120')).toMatchObject({ text: null, deletedAt: 5_001 });
  // Whether or not the message is loaded.
  for (const seq of [120, 4_950]) expect(currentCopy(s, msg(seq))).toBeNull();
  expect(currentCopy(s, msg(121))).toEqual({ ...msg(121), status: 'sent' });
  expect(currentCopy(applyEvents(s, [edited(5_004, 'm121', 'newer')]), msg(121))?.text).toBe('newer');
});

const other = { ...card, url: 'https://example.org', title: 'Other' };
/** Messages as they were while their link still had `card`. */
const linked = (from: number, to = from) => range(from, to).map((m) => ({ ...m, linkPreview: card }));
/** An edit at `cursor`, and what became of the card. */
const relinked = (cursor: number, id: string, preview: Message['linkPreview']): RoomEvent[] => [
  edited(cursor, id, 'new words'), { cursor: cursor + 1, kind: 'message.preview', id, preview },
];
/** The latest messages, all with `card`, until m4942 lost it and m4943 got another. */
const changed = () => applyEvents(loadInitial(emptyRoom(), { cursor: 5_000, messages: linked(4_941, 5_000) }), [...relinked(5_001, 'm4942', null), ...relinked(5_003, 'm4943', other)]);

it('an old copy of a loaded message does not bring back a card that was removed or replaced', () => {
  const s = changed();
  expect(currentCopy(s, linked(4_942)[0]!)).toMatchObject({ text: 'new words', linkPreview: null });
  expect(currentCopy(s, linked(4_943)[0]!)).toMatchObject({ text: 'new words', linkPreview: other });
  // The same when no edit came with it.
  const gone = applyEvents(s, [{ cursor: 5_005, kind: 'message.preview', id: 'm4944', preview: null }]);
  expect(currentCopy(gone, linked(4_944)[0]!)!.linkPreview).toBeNull();
  // A copy from after an edit that this device has not heard of is the newer one, card and all.
  expect(currentCopy(s, msg(4_942, { text: 'newest', editedAt: 6_000, linkPreview: other }))).toMatchObject({ text: 'newest', linkPreview: other });
});

it('a page that joins does not bring back a card that was removed or replaced', () => {
  const s = openRange(changed(), 'm4935', linked(4_911, 4_960), true);
  expect(s.range).toBeUndefined();
  expect(s.messages.get('m4942')).toMatchObject({ text: 'new words', linkPreview: null });
  expect(s.messages.get('m4943')).toMatchObject({ text: 'new words', linkPreview: other });
  expect(s.messages.get('m4935')!.linkPreview).toEqual(card);
});

it('a card removed or replaced after catching up is so in the range, and once it joins', () => {
  let s = openRange(loadInitial(emptyRoom(), { cursor: 100, messages: range(51, 100) }), 'm120', linked(111, 130), true);
  s = applyEvents(s, linked(101, 130).map((message): RoomEvent => ({ cursor: message.seq, kind: 'message.created', message })));
  s = applyEvents(s, [...relinked(131, 'm120', null), ...relinked(133, 'm121', other)]);
  expect(shown(s).old).toBe(true);
  expect(at(s, 'm120')).toMatchObject({ text: 'new words', linkPreview: null });
  expect(at(s, 'm121')).toMatchObject({ text: 'new words', linkPreview: other });
  s = growRange(s, linked(130));
  expect(s.range).toBeUndefined();
  expect(s.messages.get('m120')).toMatchObject({ text: 'new words', linkPreview: null });
  expect(s.messages.get('m121')).toMatchObject({ text: 'new words', linkPreview: other });
});

it('quotes: missing, asked, unknown, edited, unsent, kept from the range', () => {
  const live = loadInitial(emptyRoom(), {
    cursor: 5_000,
    messages: [msg(4_996, { replyToId: 'a' }), msg(4_997, { replyToId: 'a' }), msg(4_998, { replyToId: 'x' }), msg(4_999, { replyToId: 'm4998' }), msg(5_000)],
  });
  expect(findMessage(live, 'a')).toBeUndefined();
  expect(missingQuotes(live, shown(live), null).sort()).toEqual(['a', 'x']);
  expect(missingQuotes(live, shown(live), 'b').sort()).toEqual(['a', 'b', 'x']);
  expect(missingQuotes(live, shown(live), 'a').sort()).toEqual(['a', 'x']);
  // An unsent message shows no quote.
  const unsent = applyEvents(live, [deleted(5_001, 'm4998')]);
  expect(missingQuotes(unsent, shown(unsent), null)).toEqual(['a']);

  let s = takeQuotes(live, ['a', 'x'], [msg(7, { id: 'a' })]);
  expect(findMessage(s, 'a')?.text).toBe('text 7');
  expect(findMessage(s, 'x')).toBeNull();
  expect(missingQuotes(s, shown(s), null)).toEqual([]);
  expect(s.messages).toBe(live.messages);
  s = applyEvents(s, [edited(5_001, 'a', 'newer')]);
  expect(findMessage(s, 'a')?.text).toBe('newer');
  // An answer from before the edit, or one that lacks what is already known, changes nothing.
  s = takeQuotes(s, ['a'], []);
  expect(findMessage(s, 'a')?.text).toBe('newer');
  s = applyEvents(s, [deleted(5_002, 'a')]);
  expect(findMessage(s, 'a')).toMatchObject({ text: null, deletedAt: 5_002 });

  s = openRange(s, 'm120', [...range(101, 149), msg(150, { replyToId: 'm120' })], true);
  expect(missingQuotes(s, shown(s), 'm130')).toEqual([]);
  s = closeRange(keepQuote(s, 'm120'));
  expect(findMessage(s, 'm120')?.text).toBe('text 120');
  expect(findMessage(s, 'm121')).toBeUndefined();
  expect(findMessage(s, 'x')).toBeNull();
  expect(keepQuote(s, 'm121')).toBe(s);
});

it('reset drops both', () => {
  const s = resetRoom(takeQuotes(far(), ['a'], [msg(7, { id: 'a' })]));
  expect(s.range).toBeUndefined();
  expect(s.quotes).toBeUndefined();
  expect(s).toEqual(emptyRoom());
});
