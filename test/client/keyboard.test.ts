import { describe, expect, it } from 'vitest';
import { keyboardInset } from '@/client/lib/keyboard';

describe('keyboardInset', () => {
  it('is the covered height', () => expect(keyboardInset(844, { height: 500, offsetTop: 0 })).toBe(344));
  it('accounts for offsetTop', () => expect(keyboardInset(844, { height: 500, offsetTop: 100 })).toBe(244));
  it('is 0 without visualViewport or when negative', () => {
    expect(keyboardInset(844, null)).toBe(0);
    expect(keyboardInset(800, { height: 900, offsetTop: 0 })).toBe(0);
  });
});
