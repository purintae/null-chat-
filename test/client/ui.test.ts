import { describe, expect, it } from 'vitest';
import { initialOf } from '@/client/ui/Avatar';
import { tabKeyTarget } from '@/client/ui/TabBar';

describe('tabKeyTarget', () => {
  it('moves right and left, wrapping at the ends', () => {
    expect(tabKeyTarget('ArrowRight', 1, 4)).toBe(2);
    expect(tabKeyTarget('ArrowRight', 3, 4)).toBe(0);
    expect(tabKeyTarget('ArrowLeft', 1, 4)).toBe(0);
    expect(tabKeyTarget('ArrowLeft', 0, 4)).toBe(3);
  });
  it('jumps with Home and End', () => {
    expect(tabKeyTarget('Home', 2, 4)).toBe(0);
    expect(tabKeyTarget('End', 0, 4)).toBe(3);
  });
  it('ignores other keys', () => {
    expect(tabKeyTarget('ArrowDown', 1, 4)).toBeNull();
    expect(tabKeyTarget('Enter', 1, 4)).toBeNull();
  });
});

describe('initialOf', () => {
  it('takes the first letter, upper-case', () => {
    expect(initialOf('mint')).toBe('M');
    expect(initialOf('  Pim Narin')).toBe('P');
  });
  it('is ? for an empty name', () => {
    expect(initialOf('')).toBe('?');
    expect(initialOf('   ')).toBe('?');
  });
});
