import { describe, expect, it } from 'vitest';
import { adjacentRoom, shortcutOf } from '@/client/lib/shortcuts';
import { sortRooms } from '@/client/lib/roomPreview';

const k = (key: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing', boolean>> = {}) =>
  ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, ...mods });

it('reads the shortcuts', () => {
  expect(shortcutOf(k('k', { metaKey: true }))).toBe('switcher');
  expect(shortcutOf(k('k', { ctrlKey: true }))).toBe('switcher');
  expect(shortcutOf(k('K', { metaKey: true, shiftKey: true }))).toBeNull();
  expect(shortcutOf(k('ArrowUp', { altKey: true }))).toBe('prevRoom');
  expect(shortcutOf(k('ArrowDown', { altKey: true }))).toBe('nextRoom');
  expect(shortcutOf(k('ArrowDown', { altKey: true, shiftKey: true }))).toBeNull();
  expect(shortcutOf(k('k', { metaKey: true, isComposing: true }))).toBeNull();
  expect(shortcutOf(k('Tab', { ctrlKey: true }))).toBeNull();
  expect(shortcutOf(k('1', { metaKey: true }))).toBeNull();
});

it('walks the chat list without wrapping', () => {
  expect(adjacentRoom(['a', 'b', 'c'], 'b', 1)).toBe('c');
  expect(adjacentRoom(['a', 'b', 'c'], 'b', -1)).toBe('a');
  expect(adjacentRoom(['a', 'b', 'c'], 'c', 1)).toBeNull();
  expect(adjacentRoom(['a', 'b', 'c'], null, 1)).toBe('a');
  expect(adjacentRoom(['a', 'b', 'c'], null, -1)).toBe('c');
  expect(adjacentRoom([], null, 1)).toBeNull();
});

describe('sortRooms', () => {
  it('sorts rooms by latest message, empty rooms last', () => {
    const rooms = [{ id: 'none', lastMessage: null }, { id: 'old', lastMessage: { createdAt: 10 } }, { id: 'new', lastMessage: { createdAt: 20 } }, { id: 'unset' }];
    expect(sortRooms(rooms).map((r) => r.id)).toEqual(['new', 'old', 'none', 'unset']);
    expect(rooms[0]!.id).toBe('none');
  });
});
