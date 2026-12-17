import { OTHER_DEVICE_RECENT_MS } from '@/shared/limits';
import type { SessionInfo } from '../api';
import type { ConfirmOptions } from '../ui/confirm';
import { activityTime } from './activity';

/** The more tab's "รหัสผ่าน" row (spec 6.5). */
export function passwordValue(hasPassword: boolean): string {
  return hasPassword ? 'ตั้งแล้ว' : 'ยังไม่ได้ตั้ง';
}

/** The "อุปกรณ์" row: "N เครื่อง", or nothing while the count is not known. */
export function devicesValue(count: number | null): string {
  return count === null ? '' : `${count} เครื่อง`;
}

/** The "บัญชีที่บล็อก" row: the count, or nothing while the list is not known. */
export function blockedValue(count: number | null): string {
  return count === null ? '' : String(count);
}

/**
 * Which question "ออกจากระบบ" asks (spec 6.5).
 * - `last-way-in`: no password and no other device signed in, so after signing out only a code from
 *   admin gets back in. Also when the device count could not be loaded: without a password, the
 *   strong warning is the safe guess.
 * - `plain`: "ออกจากระบบเครื่องนี้?".
 */
export type LogoutAsk = 'last-way-in' | 'plain';

export function logoutAsk(hasPassword: boolean, sessionCount: number | null): LogoutAsk {
  if (hasPassword) return 'plain';
  return sessionCount === null || sessionCount <= 1 ? 'last-way-in' : 'plain';
}

export const LOGOUT_QUESTION: ConfirmOptions = {
  title: 'ออกจากระบบเครื่องนี้?',
  confirmLabel: 'ออกจากระบบ',
  cancelLabel: 'ยกเลิก',
};

/** The devices page: this device first, then the others by when they were last used (newest first). */
export function splitSessions(sessions: readonly SessionInfo[]): { current: SessionInfo | null; others: SessionInfo[] } {
  const current = sessions.find((s) => s.current) ?? null;
  const others = sessions.filter((s) => !s.current).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  return { current, others };
}

/** The line under another device's name: "ใช้ล่าสุด 5 นาทีที่แล้ว". */
export function lastUsed(s: Pick<SessionInfo, 'lastSeenAt'>, now: number): string {
  return `ใช้ล่าสุด ${activityTime(s.lastSeenAt, now)}`;
}

/** Other devices used within OTHER_DEVICE_RECENT_MS: a long-forgotten session is not a way back in. */
export function otherDeviceCount(sessions: readonly SessionInfo[], now: number): number {
  return sessions.filter((s) => !s.current && now - s.lastSeenAt <= OTHER_DEVICE_RECENT_MS).length;
}
