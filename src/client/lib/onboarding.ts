import type { Route } from '../nav/routes';
import { shouldShowInstallGate, type Platform } from './platform';

/**
 * Which signed-out screen a URL shows (spec 4.3 B, 6.1–6.3):
 * - `/signin`, `/signin/wait` open as they are, gate or not;
 * - `/install` is the guide as a page (opened from the add-link landing or "มีบัญชีอยู่แล้ว");
 * - `/add/:username` in iPhone Safari, before "ใช้ใน Safari ต่อ": the add-link landing;
 * - otherwise iPhone Safari, before "ใช้ใน Safari ต่อ": the install guide as the first screen (the gate);
 * - otherwise sign-up. Any other path (a tab, a room, a signed-in page) shows sign-up too: signing
 *   up or in then starts the app over at the chats list, or at the `/add/` link it came from.
 */
export type SignedOutView = 'signin' | 'signinWait' | 'installPage' | 'addLanding' | 'gate' | 'start';

export function signedOutView(route: Route, p: Pick<Platform, 'ios' | 'standalone'>, skipped: boolean): SignedOutView {
  if (route.name === 'signin' || route.name === 'signinWait') return route.name;
  if (route.name === 'install') return 'installPage';
  const gate = shouldShowInstallGate({ ios: p.ios, standalone: p.standalone, skipped });
  if (route.name === 'addLink' && gate) return 'addLanding';
  return gate ? 'gate' : 'start';
}

/**
 * Signed in, what shows: the shell, or (right after signing up) the "ได้ username" screen and the
 * password page it opens, `/more/password`, which comes back to it (spec 6.1 step 3).
 */
export type SignedInView = 'shell' | 'created' | 'password';

export function signedInView(created: boolean, route: Route): SignedInView {
  if (!created) return 'shell';
  return route.name === 'more' && route.page === 'password' ? 'password' : 'created';
}

/**
 * "Just signed up, not in yet": kept in sessionStorage, so the screen survives a reload (Safari's
 * edge swipe back reloads the page) and goes with the tab. `addUsername` is the `/add/` link the
 * account was made from, sent without asking once the person goes in.
 */
export const CREATED_KEY = 'nc.created';
export interface CreatedFlag {
  addUsername: string | null;
}

export function loadCreated(storage: Pick<Storage, 'getItem'>): CreatedFlag | null {
  try {
    const raw = storage.getItem(CREATED_KEY);
    if (raw === null) return null;
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return null;
    const add = (v as { addUsername?: unknown }).addUsername;
    return { addUsername: typeof add === 'string' && add !== '' ? add : null };
  } catch {
    return null;
  }
}

export function saveCreated(storage: Pick<Storage, 'setItem'>, flag: CreatedFlag): void {
  try {
    storage.setItem(CREATED_KEY, JSON.stringify(flag));
  } catch {
    /* the flag then lives in the app's state only */
  }
}

/**
 * The `/add/` link waiting to be sent. Right after signing up it is the flag's (null included: an
 * account made without a link must not pick up a link opened later in the tab, which would then go
 * out without asking); otherwise the one in the URL this page was opened at.
 */
export function initialAddUsername(created: CreatedFlag | null, linkInUrl: string | null): string | null {
  return created ? created.addUsername : linkInUrl;
}

export function clearCreated(storage: Pick<Storage, 'removeItem'>): void {
  try {
    storage.removeItem(CREATED_KEY);
  } catch {
    /* nothing kept */
  }
}

/** Under "ใช้ใน Safari ต่อ", on the install guide and on the add-link landing (spec 6.1). */
export const SAFARI_NOTE = 'แชทใน Safari กับในแอปเป็นคนละที่กัน และใน Safari ไม่มีแจ้งเตือน';

/**
 * Who reads the install guide: someone about to sign up, someone with an account elsewhere (from
 * "มีบัญชีอยู่แล้ว"), or someone signed in here in Safari (from เพิ่มเติม). Only the last step differs:
 * the app on the home screen is a new place, so the last two sign in there instead of signing up.
 */
export type InstallReader = 'new' | 'existing' | 'signedIn';
export type StepIcon = 'share' | 'ellipsis' | 'add' | 'phone';

export function installSteps(inApp: boolean, reader: InstallReader): { icon: StepIcon; text: string }[] {
  const open: Record<InstallReader, string> = {
    new: 'เปิด Null[Chat] จากหน้าจอโฮม แล้วสมัครในนั้น',
    existing: 'เปิด Null[Chat] จากหน้าจอโฮม แล้วกด "มีบัญชีอยู่แล้ว"',
    signedIn: 'เปิด Null[Chat] จากหน้าจอโฮม กด "มีบัญชีอยู่แล้ว" แล้วกดอนุญาตจากที่นี่',
  };
  return [
    // LINE, Facebook, Instagram, Messenger: their own browser has no "add to home screen".
    inApp ? { icon: 'ellipsis', text: 'แตะ ••• แล้วเลือกเปิดใน Safari' } : { icon: 'share', text: 'แตะปุ่มแชร์ที่แถบล่างของ Safari' },
    { icon: 'add', text: 'เลือก "เพิ่มไปยังหน้าจอโฮม"' },
    { icon: 'phone', text: open[reader] },
  ];
}

/** "✕" on the chat tab's enable-notifications banner was pressed on this device. */
export const PUSH_PROMPT_DISMISSED_KEY = 'nc.pushPromptDismissed';

/** Storage that throws reads as not dismissed. */
export function pushPromptDismissed(storage: Pick<Storage, 'getItem'>): boolean {
  try {
    return storage.getItem(PUSH_PROMPT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Remembers the dismissal; where storage is refused it holds for this page only (the caller's state). */
export function dismissPushPrompt(storage: Pick<Storage, 'setItem'>): void {
  try {
    storage.setItem(PUSH_PROMPT_DISMISSED_KEY, '1');
  } catch {
    /* private mode or full: the banner still goes */
  }
}

/** The chat tab's banner: only where notifications can be turned on, are off, and were not waved away. */
export function shouldOfferPush(p: { support: 'ok' | 'needs-install' | 'unsupported' | 'denied'; on: boolean; dismissed: boolean }): boolean {
  return p.support === 'ok' && !p.on && !p.dismissed;
}
