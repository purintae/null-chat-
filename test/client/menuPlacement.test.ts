import { describe, expect, it } from 'vitest';
import { menuPlacement } from '@/client/lib/menuPlacement';

// A list area from y=100 to y=600; the menu is 150px tall.
const box = { top: 100, bottom: 600 };

describe('menuPlacement', () => {
  it('opens down when the menu fits below the message', () => {
    expect(menuPlacement({ menuTop: 300, menuHeight: 150, anchorTop: 250 }, box)).toBe('down');
  });
  it('opens up for the last message near the bottom edge', () => {
    expect(menuPlacement({ menuTop: 560, menuHeight: 150, anchorTop: 480 }, box)).toBe('up');
  });
  it('scrolls into view when it fits neither way (very tall message)', () => {
    expect(menuPlacement({ menuTop: 560, menuHeight: 150, anchorTop: 150 }, box)).toBe('scroll');
  });
  it('treats exactly touching the bottom edge as fitting', () => {
    expect(menuPlacement({ menuTop: 450, menuHeight: 150, anchorTop: 400 }, box)).toBe('down');
  });
});
