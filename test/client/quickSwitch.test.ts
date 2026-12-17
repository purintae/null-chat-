import { expect, it } from 'vitest';
import { matchRooms, type SwitchEntry } from '@/client/lib/quickSwitch';

/** The chats list's order (sortRooms): the room without messages last. Nok's room is closed (blocked). */
const entries: SwitchEntry[] = [
  { roomId: 'r1', name: 'มิ้นท์', username: 'mint-k3x9pq', hasMessages: true },
  { roomId: 'r2', name: 'Mint Chanida', username: 'chanida-aaaaaa', hasMessages: true },
  { roomId: 'r3', name: 'Nok', username: 'nok-bbbbbb', hasMessages: true },
  { roomId: 'r4', name: 'Pim', username: 'pim-cccccc', hasMessages: false },
];
const ids = (list: SwitchEntry[]) => list.map((e) => e.roomId);

it('"มิ้น" finds "มิ้นท์"', () => {
  expect(ids(matchRooms(entries, 'มิ้น'))).toEqual(['r1']);
});

it('"MINT" finds "Mint Chanida" (any case), and the username mint-…', () => {
  expect(ids(matchRooms(entries, 'MINT'))).toEqual(['r1', 'r2']);
  expect(ids(matchRooms(entries, 'chanida'))).toEqual(['r2']);
});

it('"k3x9" finds the username mint-k3x9pq', () => {
  expect(ids(matchRooms(entries, 'k3x9'))).toEqual(['r1']);
});

it('an empty query (or spaces) gives every room in the order given', () => {
  expect(ids(matchRooms(entries, ''))).toEqual(['r1', 'r2', 'r3', 'r4']);
  expect(ids(matchRooms(entries, '   '))).toEqual(['r1', 'r2', 'r3', 'r4']);
});

it('a closed room is found too, and the order is kept', () => {
  expect(ids(matchRooms(entries, 'nok'))).toEqual(['r3']);
  expect(ids(matchRooms(entries, 'n'))).toEqual(['r1', 'r2', 'r3']);
});

it('the query is trimmed and NFC-normalized: a decomposed form matches the composed name', () => {
  const composed = [{ roomId: 'x', name: 'Café', username: 'cafe-aaaaaa', hasMessages: true }];
  expect(ids(matchRooms(composed, '  café '))).toEqual(['x']);
});

it('matches handles and invite links without treating an empty handle as a wildcard', () => {
  expect(ids(matchRooms(entries, '  @MINT  '))).toEqual(['r1']);
  expect(ids(matchRooms(entries, 'https://example.test/add/MINT-k3x9pq#invite'))).toEqual(['r1']);
  expect(matchRooms(entries, '@')).toEqual([]);
  expect(matchRooms(entries, '/add/')).toEqual([]);
});
