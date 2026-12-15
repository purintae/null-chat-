import { describe, expect, it } from 'vitest';
import { blockedValue, devicesValue, lastUsed, LOGOUT_QUESTION, logoutAsk, logoutStep, otherDeviceCount, passwordValue, splitSessions } from '@/client/lib/more';

describe('more tab values', () => {
  it('password row says whether one is set', () => {
    expect(passwordValue(false)).toBe('ยังไม่ได้ตั้ง');
    expect(passwordValue(true)).toBe('ตั้งแล้ว');
  });
  it('devices row counts devices, blank while unknown', () => {
    expect(devicesValue(3)).toBe('3 เครื่อง');
    expect(devicesValue(1)).toBe('1 เครื่อง');
    expect(devicesValue(null)).toBe('');
  });
  it('blocked row is the bare count, zero included, blank while unknown', () => {
    expect(blockedValue(2)).toBe('2');
    expect(blockedValue(0)).toBe('0');
    expect(blockedValue(null)).toBe('');
  });
});

describe('logoutAsk', () => {
  it('warns hard with no password and only this device', () => {
    expect(logoutAsk(false, 1)).toBe('last-way-in');
  });
  it('warns hard with no password when the device count is unknown (the safe guess)', () => {
    expect(logoutAsk(false, null)).toBe('last-way-in');
  });
  it('asks plainly with no password while another device is signed in', () => {
    expect(logoutAsk(false, 2)).toBe('plain');
  });
  it('asks plainly with a password, whatever the count', () => {
    expect(logoutAsk(true, 1)).toBe('plain');
    expect(logoutAsk(true, null)).toBe('plain');
    expect(logoutAsk(true, 4)).toBe('plain');
  });
  it('treats an impossible zero like one (never the weaker question)', () => {
    expect(logoutAsk(false, 0)).toBe('last-way-in');
  });
});

describe('logoutStep', () => {
  it('strong warning: confirm sets a password, cancel ("ออกจากระบบ") signs out', () => {
    expect(logoutStep('last-way-in', true)).toBe('set-password');
    expect(logoutStep('last-way-in', false)).toBe('sign-out');
  });
  it('plain question: confirm signs out, cancel stays', () => {
    expect(logoutStep('plain', true)).toBe('sign-out');
    expect(logoutStep('plain', false)).toBe('stay');
  });
  it('a dismissed question (Escape) never signs out', () => {
    expect(logoutStep('last-way-in', null)).toBe('stay');
    expect(logoutStep('plain', null)).toBe('stay');
  });
});

describe('LOGOUT_QUESTION', () => {
  it('strong warning: "ตั้งรหัสผ่านก่อน" is the main answer and has focus, "ออกจากระบบ" the destructive cancel', () => {
    expect(LOGOUT_QUESTION['last-way-in']).toEqual({
      title: 'ออกแล้วอาจกลับเข้ามาไม่ได้',
      body: 'ยังไม่ได้ตั้งรหัสผ่าน และไม่มีเครื่องอื่นที่เข้าบัญชีนี้อยู่ ถ้าออกตอนนี้ จะเข้าบัญชีนี้ได้อีกทางเดียวคือขอโค้ดจาก admin',
      confirmLabel: 'ตั้งรหัสผ่านก่อน',
      cancelLabel: 'ออกจากระบบ',
      destructive: 'cancel',
      focus: 'confirm',
    });
  });
  it('plain question: "ออกจากระบบ" confirms (the main answer: the visitor chose it), "ยกเลิก" cancels, focus starts on the way out', () => {
    expect(LOGOUT_QUESTION.plain).toEqual({ title: 'ออกจากระบบเครื่องนี้?', confirmLabel: 'ออกจากระบบ', cancelLabel: 'ยกเลิก' });
  });
});

describe('splitSessions', () => {
  const s = (id: string, lastSeenAt: number, current = false) => ({ id, deviceLabel: id, lastSeenAt, current });
  it('puts this device apart and the others newest first', () => {
    const { current, others } = splitSessions([s('a', 1), s('me', 2, true), s('b', 5), s('c', 3)]);
    expect(current?.id).toBe('me');
    expect(others.map((o) => o.id)).toEqual(['b', 'c', 'a']);
  });
  it('has no current when the list lacks it', () => {
    expect(splitSessions([s('a', 1)]).current).toBeNull();
    expect(splitSessions([])).toEqual({ current: null, others: [] });
  });
});

describe('lastUsed', () => {
  it('says when, as the activity tab does', () => {
    const now = new Date(2026, 11, 11, 12, 0).getTime();
    expect(lastUsed({ lastSeenAt: now - 5 * 60_000 }, now)).toBe('ใช้ล่าสุด 5 นาทีที่แล้ว');
    expect(lastUsed({ lastSeenAt: now - 30_000 }, now)).toBe('ใช้ล่าสุด เมื่อสักครู่');
  });
});

describe('otherDeviceCount', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = 1_800_000_000_000;
  const s = (current: boolean, ago: number) => ({ id: `s${ago}${current}`, deviceLabel: 'x', lastSeenAt: now - ago, current });
  it('counts only other sessions used within 14 days', () => {
    expect(otherDeviceCount([s(true, 0), s(false, 3 * DAY), s(false, 20 * DAY)], now)).toBe(1);
  });
  it('keeps a device used exactly 14 days ago and ignores the current one', () => {
    expect(otherDeviceCount([s(true, 0), s(false, 14 * DAY)], now)).toBe(1);
    expect(otherDeviceCount([s(true, 0)], now)).toBe(0);
  });
});
