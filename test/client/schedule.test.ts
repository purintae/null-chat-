import { describe, expect, it } from 'vitest';
import { barText, fromInput, quickTimes, rowState, timeAllowed, timeLabel, toInput } from '@/client/lib/schedule';
import { SCHEDULE_MAX_MS, SCHEDULE_MIN_MS } from '@/shared/limits';
import type { ScheduledMessage } from '@/shared/protocol';

/** Device time, December 2026 (the 29th is a Tuesday). */
const at = (d: number, h: number, min = 0, s = 0) => new Date(2026, 11, d, h, min, s).getTime();
const item = (over: Partial<ScheduledMessage> = {}): ScheduledMessage => ({
  id: 'a', roomId: 'r1', text: 'ถึงบ้านแล้วบอกด้วย', replyToId: null, sendAt: at(29, 20), createdAt: at(29, 9), state: 'waiting', ...over,
});

describe('quickTimes', () => {
  it('three quick times in the afternoon', () => {
    expect(quickTimes(at(29, 11, 40))).toEqual([
      { key: 'hour', label: 'อีก 1 ชั่วโมง', at: at(29, 12, 40) },
      { key: 'tonight', label: 'คืนนี้', at: at(29, 20) },
      { key: 'morning', label: 'พรุ่งนี้เช้า', at: at(30, 8) },
    ]);
  });
  it('gives whole milliseconds, which is all the server takes, though its clock is known to half of one', () => {
    for (const q of quickTimes(at(29, 11, 40) + 0.5)) expect(Number.isInteger(q.at)).toBe(true);
  });
  it('tonight goes five minutes before eight', () => {
    const keys = (now: number) => quickTimes(now).map((q) => q.key);
    expect(keys(at(29, 19, 55))).toContain('tonight');
    expect(keys(at(29, 19, 55, 1))).not.toContain('tonight');
  });
  it("after midnight the morning is today's", () => {
    const morning = (now: number) => quickTimes(now).find((q) => q.key === 'morning')!;
    for (const now of [at(29, 0), at(29, 5, 59)]) expect(morning(now)).toEqual({ key: 'morning', label: 'เช้านี้', at: at(29, 8) });
    expect(morning(at(29, 6))).toEqual({ key: 'morning', label: 'พรุ่งนี้เช้า', at: at(30, 8) });
  });
});

it('labels', () => {
  const now = at(29, 11, 40);
  expect(timeLabel(at(29, 20), now)).toBe('วันนี้ 20:00');
  expect(timeLabel(at(30, 8), now)).toBe('พ. 30 ธ.ค. 08:00');
  expect(timeLabel(new Date(2027, 0, 1, 8, 0).getTime(), now)).toBe('ศ. 1 ม.ค. 2570 08:00');
});

it('allowed: one minute to one year', () => {
  const now = at(29, 11, 40);
  expect(timeAllowed(now + SCHEDULE_MIN_MS - 1, now)).toBe(false);
  expect(timeAllowed(now + SCHEDULE_MIN_MS, now)).toBe(true);
  expect(timeAllowed(now + SCHEDULE_MAX_MS, now)).toBe(true);
  expect(timeAllowed(now + SCHEDULE_MAX_MS + 1, now)).toBe(false);
});

it('input round trip, and junk', () => {
  expect(toInput(at(30, 9, 5, 42))).toBe('2026-12-30T09:05');
  expect(fromInput(toInput(at(30, 9, 5, 42)))).toBe(at(30, 9, 5));
  expect(fromInput('')).toBeNull();
  expect(fromInput('x')).toBeNull();
});

it('bar text', () => {
  const now = at(29, 11, 40);
  const two = [item({ id: 'b', sendAt: at(30, 8) }), item()];
  expect(barText(two, now)).toEqual({ text: 'รอส่ง 2 ข้อความ · ถัดไปวันนี้ 20:00', failed: false });
  expect(barText([item({ id: 'f', state: 'failed' }), ...two], now)).toEqual({ text: 'ส่งไม่ได้ 1 ข้อความ', failed: true });
  // Being tried, or checked: the time it was set for has passed.
  const late = [item({ id: 'u', state: 'unsure', sendAt: at(29, 11) }), item({ id: 's', state: 'sending', sendAt: at(29, 9) })];
  expect(barText([...late, ...two], now)).toEqual({ text: 'กำลังลองส่ง 2 ข้อความ', failed: false });
  expect(barText([item({ id: 'f', state: 'failed' }), ...late], now)).toEqual({ text: 'ส่งไม่ได้ 1 ข้อความ', failed: true });
});

it('row state', () => {
  const sendAt = at(29, 9);
  expect(rowState(item({ sendAt }), sendAt - 1)).toBe('waiting');
  expect(rowState(item({ sendAt, state: 'unsure' }), at(29, 9, 10))).toBe('trying');
  expect(rowState(item({ sendAt, state: 'sending' }), at(29, 9))).toBe('trying');
  expect(rowState(item({ sendAt, state: 'unsure' }), at(29, 10, 1))).toBe('checking');
  expect(rowState(item({ sendAt, state: 'failed' }), at(29, 10, 1))).toBe('failed');
});
