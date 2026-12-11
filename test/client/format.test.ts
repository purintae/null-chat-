import { describe, expect, it } from 'vitest';
import { countLabel, countdown, listTime, usernamePreview } from '@/client/lib/format';

describe('listTime', () => {
  const now = new Date(2026, 11, 11, 15, 0).getTime();
  const at = (d: number, h: number, min: number) => new Date(2026, 11, d, h, min).getTime();
  it('shows HH:mm today', () => expect(listTime(at(11, 13, 26), now)).toBe('13:26'));
  it('says yesterday', () => expect(listTime(at(10, 23, 59), now)).toBe('เมื่อวาน'));
  it('uses the short weekday within 7 days', () => {
    expect(listTime(at(8, 9, 0), now)).toBe(new Date(2026, 11, 8).toLocaleDateString('th-TH', { weekday: 'short' }));
  });
  it('uses the short date from 7 days on', () => {
    expect(listTime(at(1, 9, 0), now)).toBe(new Date(2026, 11, 1).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }));
  });
});

describe('countLabel', () => {
  it('caps at 99+', () => {
    expect(countLabel(0)).toBe('0');
    expect(countLabel(99)).toBe('99');
    expect(countLabel(100)).toBe('99+');
  });
});

describe('usernamePreview', () => {
  it('previews a valid name', () => {
    expect(usernamePreview('Jean Purin')).toBe('jean-••••••');
    expect(usernamePreview('Mary-Jane Lee')).toBe('mary-jane-••••••');
  });
  it('is null for an invalid name', () => expect(usernamePreview('จีน')).toBeNull());
});

describe('countdown', () => {
  it('formats m:ss and never goes negative', () => {
    expect(countdown(272000)).toBe('4:32');
    expect(countdown(-5)).toBe('0:00');
  });
});
