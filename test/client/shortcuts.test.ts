import { describe, expect, it } from 'vitest';
import { adjacentRoom, inOtherTextField, shortcutOf } from '@/client/lib/shortcuts';
import { sortRooms } from '@/client/lib/roomPreview';

const k = (key: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing', boolean>> = {}) =>
  ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, ...mods });

it('reads the shortcuts', () => {
  for (const mac of [true, false]) {
    expect(shortcutOf(k('K', { metaKey: mac, ctrlKey: !mac, shiftKey: true }), mac)).toBeNull();
    expect(shortcutOf(k('ArrowUp', { altKey: true }), mac)).toBe('prevRoom');
    expect(shortcutOf(k('ArrowDown', { altKey: true }), mac)).toBe('nextRoom');
    expect(shortcutOf(k('ArrowDown', { altKey: true, shiftKey: true }), mac)).toBeNull();
    expect(shortcutOf(k('k', { metaKey: mac, ctrlKey: !mac, isComposing: true }), mac)).toBeNull();
    expect(shortcutOf(k('Tab', { ctrlKey: true }), mac)).toBeNull();
    expect(shortcutOf(k('1', { metaKey: true }), mac)).toBeNull();
  }
});

it('opens the switcher with Cmd+K on a Mac and Ctrl+K elsewhere, never the other one (R24)', () => {
  expect(shortcutOf(k('k', { metaKey: true }), true)).toBe('switcher');
  // On a Mac, Ctrl+K in a text field is the system's "delete to the end of the line".
  expect(shortcutOf(k('k', { ctrlKey: true }), true)).toBeNull();
  expect(shortcutOf(k('k', { ctrlKey: true }), false)).toBe('switcher');
  expect(shortcutOf(k('k', { metaKey: true }), false)).toBeNull();
  expect(shortcutOf(k('k', { metaKey: true, ctrlKey: true }), true)).toBeNull();
  expect(shortcutOf(k('k', { metaKey: true, ctrlKey: true }), false)).toBeNull();
});

it('tells a text field other than the room\'s composer (R26)', () => {
  const el = (html: string) => {
    const host = document.createElement('div');
    host.innerHTML = html;
    return host.firstElementChild as HTMLElement;
  };
  expect(inOtherTextField(el('<input type="search">'))).toBe(true);
  expect(inOtherTextField(el('<input>'))).toBe(true);
  expect(inOtherTextField(el('<input type="password">'))).toBe(true);
  expect(inOtherTextField(el('<textarea></textarea>'))).toBe(true);
  expect(inOtherTextField(el('<textarea id="composer"></textarea>'))).toBe(false);
  expect(inOtherTextField(el('<input type="checkbox">'))).toBe(false);
  expect(inOtherTextField(el('<button>x</button>'))).toBe(false);
  expect(inOtherTextField(null)).toBe(false);
  expect(inOtherTextField(window)).toBe(false);
  const editable = el('<div contenteditable="true"><span>a</span></div>');
  document.body.append(editable);
  expect(inOtherTextField(editable)).toBe(true);
  editable.remove();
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
