import { describe, expect, it } from 'vitest';
import {
  clearSignin,
  countdownAnnouncement,
  readSignin,
  SIGNIN_KEY,
  signinButtons,
  signinUsername,
  signinWayAfter,
  waitPhase,
  writeSignin,
  type SigninWay,
} from '@/client/lib/signin';
import { countdown } from '@/client/lib/format';

function memory(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
const REQUEST = { requestId: 'req-1', pollSecret: 's3cret', expiresAt: 1_000_000 };

describe('the sign-in state kept for the tab', () => {
  it('round-trips the username and the request; cancelling keeps the username only', () => {
    const s = memory();
    expect(readSignin(s)).toEqual({ username: '', request: null });
    writeSignin(s, { username: 'jean-k3x9pq', request: REQUEST });
    expect(readSignin(s)).toEqual({ username: 'jean-k3x9pq', request: REQUEST });
    writeSignin(s, { username: 'jean-k3x9pq', request: null });
    expect(readSignin(s)).toEqual({ username: 'jean-k3x9pq', request: null });
    clearSignin(s);
    expect(readSignin(s)).toEqual({ username: '', request: null });
  });
  it('drops a malformed request and survives junk', () => {
    const s = memory();
    s.setItem(SIGNIN_KEY, JSON.stringify({ username: 'a', request: { requestId: 'x', expiresAt: '1' } }));
    expect(readSignin(s)).toEqual({ username: 'a', request: null });
    s.setItem(SIGNIN_KEY, '{');
    expect(readSignin(s)).toEqual({ username: '', request: null });
  });
});

describe('signinUsername (spec 6.2: any case, @, a pasted link)', () => {
  it('accepts what "เพิ่มเพื่อน" accepts', () => {
    expect(signinUsername('Jean-K3X9PQ')).toBe('jean-k3x9pq');
    expect(signinUsername('  @jean-k3x9pq ')).toBe('jean-k3x9pq');
    expect(signinUsername('https://chat.example/add/jean-k3x9pq')).toBe('jean-k3x9pq');
    expect(signinUsername('แอดฉันใน Null[Chat]: jean-k3x9pq https://chat.example/add/jean-k3x9pq')).toBe('jean-k3x9pq');
  });
  it('refuses a shape that no username has (no suffix, a typo in it)', () => {
    expect(signinUsername('jean')).toBeNull();
    expect(signinUsername('jean-k3x9p')).toBeNull();
    expect(signinUsername('jean-k3x9p0')).toBeNull(); // 0 is not in the suffix alphabet
    expect(signinUsername('')).toBeNull();
  });
});

describe('the two ways in switch back and forth (D5)', () => {
  it('first: ask the device (main), or open the password field', () => {
    expect(signinButtons('choose')).toEqual({ primary: 'askDevice', secondary: 'showPassword' });
  });
  it('"ใส่รหัสผ่าน" makes the password the main way and keeps asking the device one tap away', () => {
    const way = signinWayAfter('choose', 'showPassword');
    expect(way).toBe('password');
    expect(signinButtons(way)).toEqual({ primary: 'submitPassword', secondary: 'askDevice' });
  });
  it('sending (either way) leaves the way as it is', () => {
    for (const way of ['choose', 'password'] as SigninWay[]) {
      expect(signinWayAfter(way, 'askDevice')).toBe(way);
      expect(signinWayAfter(way, 'submitPassword')).toBe(way);
    }
    expect(signinWayAfter('password', 'showPassword')).toBe('password');
  });
});

describe('waiting: the clock and the state (D6)', () => {
  const exp = 300_000;
  it('counts down m:ss from expiresAt', () => {
    expect(countdown(exp - 0)).toBe('5:00');
    expect(countdown(exp - 28_000)).toBe('4:32');
    expect(countdown(-5)).toBe('0:00');
  });
  it('runs out on the clock before the server says so', () => {
    expect(waitPhase('waiting', exp, exp - 1)).toBe('waiting');
    expect(waitPhase('waiting', exp, exp)).toBe('expired');
  });
  it('an answer stays, whatever the clock', () => {
    for (const p of ['approved', 'denied', 'expired', 'signInFailed'] as const) expect(waitPhase(p, exp, exp + 10)).toBe(p);
  });
  it('a screen reader hears the clock at a few marks only', () => {
    const heard = new Set<string>();
    for (let ms = 300_000; ms >= 0; ms -= 1000) {
      const a = countdownAnnouncement(ms);
      if (a) heard.add(a);
    }
    expect([...heard]).toEqual(['เหลือเวลา 4 นาที', 'เหลือเวลา 3 นาที', 'เหลือเวลา 2 นาที', 'เหลือเวลา 1 นาที', 'เหลือเวลา 30 วินาที']);
    expect(countdownAnnouncement(300_000)).toBeNull(); // nothing on arrival
    expect(countdownAnnouncement(240_000)).toBe('เหลือเวลา 4 นาที');
    expect(countdownAnnouncement(239_000)).toBe('เหลือเวลา 4 นาที'); // unchanged, so not read again
    expect(countdownAnnouncement(0)).toBeNull();
  });
});
