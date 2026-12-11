import { describe, expect, it } from 'vitest';
import {
  deriveUsernameBase,
  normalizeUsername,
  randomSuffix,
  validateProfileName,
} from '@/shared/names';

describe('validateProfileName / deriveUsernameBase', () => {
  it.each([
    ['Jean Purin', 'Jean Purin', 'jean'],
    ['  Jean   Purin ', 'Jean Purin', 'jean'],
    ['Mary-Jane Lee', 'Mary-Jane Lee', 'mary-jane'],
    ["O'Neil", "O'Neil", 'oneil'],
    ['J', 'J', 'j'],
    ['Jean-', 'Jean-', 'jean'],
    ['A.B. Smith', 'A.B. Smith', 'ab'],
    ['Abcdefghijklmnopqrstuvwxyz Z', 'Abcdefghijklmnopqrstuvwxyz Z', 'abcdefghijklmnopqrst'],
  ])('accepts %j', (raw, value, base) => {
    expect(validateProfileName(raw)).toEqual({ ok: true, value });
    expect(deriveUsernameBase(value)).toBe(base);
  });

  it.each([
    ['จีน', 'not_english'],
    ['Jean2', 'not_english'],
    ['Jean_P', 'not_english'],
    ['', 'length'],
    ['   ', 'length'],
    ['A'.repeat(41), 'length'],
    ['-Jean', 'must_start_letter'],
    ["'Jean", 'must_start_letter'],
  ])('rejects %j with %s', (raw, error) => {
    expect(validateProfileName(raw)).toEqual({ ok: false, error });
  });
});

describe('randomSuffix', () => {
  it('suffix is 6 chars from the alphabet', () => {
    for (let i = 0; i < 200; i++) {
      expect(randomSuffix()).toMatch(/^[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
    }
  });
});

describe('normalizeUsername', () => {
  it('lowercases and trims', () => {
    expect(normalizeUsername('  Jean-K3X9PQ ')).toBe('jean-k3x9pq');
  });
});
