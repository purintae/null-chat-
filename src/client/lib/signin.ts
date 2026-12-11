import { isUsernameFormat, usernameFromInput } from '@/shared/names';

/** The toast id of a failed sign-in call ("มีบัญชีอยู่แล้ว" and waiting): one at a time, gone on success. */
export const SIGNIN_FAILED = 'signin-failed';

/** A login request this device made and is waiting on (POST /api/login/request). */
export interface PendingLogin {
  requestId: string;
  pollSecret: string;
  expiresAt: number;
}

/**
 * "มีบัญชีอยู่แล้ว" state that must outlive the screen: the username typed, and the request being
 * waited on. In sessionStorage (this tab only, gone with it), so `/signin/wait` picks the request up
 * again after a reload: Safari reloads the page on an edge swipe back, and may reload a tab left in
 * the background while the person approves on their other device.
 */
export const SIGNIN_KEY = 'nc.signin';
export interface SigninState {
  username: string;
  request: PendingLogin | null;
}

const isPending = (v: unknown): v is PendingLogin => {
  if (typeof v !== 'object' || v === null) return false;
  const p = v as Record<string, unknown>;
  return typeof p.requestId === 'string' && typeof p.pollSecret === 'string' && typeof p.expiresAt === 'number';
};

export function readSignin(storage: Pick<Storage, 'getItem'>): SigninState {
  try {
    const raw = storage.getItem(SIGNIN_KEY);
    if (raw !== null) {
      const v: unknown = JSON.parse(raw);
      if (typeof v === 'object' && v !== null) {
        const { username, request } = v as Record<string, unknown>;
        return { username: typeof username === 'string' ? username : '', request: isPending(request) ? request : null };
      }
    }
  } catch {
    /* unreadable: start empty */
  }
  return { username: '', request: null };
}

export function writeSignin(storage: Pick<Storage, 'setItem'>, state: SigninState): void {
  try {
    storage.setItem(SIGNIN_KEY, JSON.stringify(state));
  } catch {
    /* then a reload loses it, as before */
  }
}

/** Signed in: nothing of it is needed again. */
export function clearSignin(storage: Pick<Storage, 'removeItem'>): void {
  try {
    storage.removeItem(SIGNIN_KEY);
  } catch {
    /* nothing kept */
  }
}

/**
 * The username field (spec 6.2): any case, an @username or a pasted "ลิงก์ของฉัน" (as on
 * "เพิ่มเพื่อน"). Only the shape is checked, which says nothing about whether the account exists.
 */
export function signinUsername(input: string): string | null {
  const username = usernameFromInput(input);
  return isUsernameFormat(username) ? username : null;
}

/**
 * The two ways in (D5) and how they swap. First both are offered: asking the device in use is the
 * main one, the password the other. "ใส่รหัสผ่าน" opens the password field and makes signing in with
 * it the main button; asking the device stays right under it, one tap away, so the way back is
 * always there (the old screen had none).
 */
export type SigninWay = 'choose' | 'password';
export type SigninAction = 'askDevice' | 'showPassword' | 'submitPassword';

export function signinButtons(way: SigninWay): { primary: SigninAction; secondary: SigninAction } {
  return way === 'choose' ? { primary: 'askDevice', secondary: 'showPassword' } : { primary: 'submitPassword', secondary: 'askDevice' };
}

/** The way after a button: only "ใส่รหัสผ่าน" changes it (asking the device leaves for the waiting screen). */
export function signinWayAfter(way: SigninWay, action: SigninAction): SigninWay {
  return action === 'showPassword' ? 'password' : way;
}

/**
 * The waiting screen's state (D6). The poll answers approved, denied or expired; the clock can also
 * run out before the server says so, which counts as expired at once. After approval, `me()` either
 * signs in or fails ('signInFailed', with a retry).
 */
export type WaitPhase = 'waiting' | 'approved' | 'denied' | 'expired' | 'signInFailed';

export function waitPhase(phase: WaitPhase, expiresAt: number, now: number): WaitPhase {
  return phase === 'waiting' && now >= expiresAt ? 'expired' : phase;
}

/**
 * What the screen reader hears about the clock: a few times, not every second. Nothing at first
 * (the page says what it is waiting for), then each whole minute from 4 down, then the last 30 s.
 * The words change only when a mark is passed, so a polite live region reads each mark once.
 */
export function countdownAnnouncement(msLeft: number): string | null {
  const s = Math.ceil(msLeft / 1000);
  if (s <= 0 || s > 240) return null;
  if (s <= 30) return 'เหลือเวลา 30 วินาที';
  return `เหลือเวลา ${Math.ceil(s / 60)} นาที`;
}
