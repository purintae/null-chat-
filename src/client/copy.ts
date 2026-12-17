import type { NameError } from '@/shared/names';
import { PROFILE_NAME_MAX } from '@/shared/limits';
import type { Peer } from '@/shared/types';
import { ApiError } from './api';

export const nameErrorText: Record<NameError, string> = {
  not_english: 'ใช้ได้เฉพาะตัวอักษรภาษาอังกฤษ',
  length: `ชื่อต้องยาว 1 ถึง ${PROFILE_NAME_MAX} ตัวอักษร`,
  must_start_letter: 'ต้องขึ้นต้นด้วยตัวอักษร',
};

/** Short Thai message for a failed API call; `byError` maps known server error codes. */
export function apiErrorText(e: unknown, byError: Record<string, string> = {}): string {
  if (e instanceof ApiError) {
    if (e.error && byError[e.error]) return byError[e.error]!;
    if (e.status === 429) return 'ลองบ่อยเกินไป รอสักครู่แล้วลองใหม่';
    return 'ทำไม่สำเร็จ ลองอีกครั้ง';
  }
  return 'เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง';
}

/** What the server says to a profile photo it did not take (`PUT /api/me/avatar`). */
export const avatarErrorText: Record<string, string> = {
  not_image: 'ไฟล์นี้ไม่ใช่รูป เลือกรูปอื่น',
  too_large: 'รูปใหญ่เกินไป เลือกรูปอื่น',
  storage_full: 'พื้นที่เก็บไฟล์ของแอปเต็ม',
  upload_failed: 'อัปโหลดรูปไม่สำเร็จ ลองอีกครั้ง',
};

/** `/add/:username` → username, otherwise null. */
export function parseAddPath(pathname: string): string | null {
  const m = /^\/add\/([^/]+)\/?$/.exec(pathname);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return null;
  }
}

/** Shown once after the first received message, while there is no password. */
export const NUDGE_TEXT = 'ตั้งรหัสผ่านไว้ แชทนี้จะได้ไม่หายถ้าเปลี่ยนเครื่อง';
/** The same nudge on one line, for a short screen or a large text size (F16). */
export const NUDGE_SHORT = 'ตั้งรหัสผ่านกันแชทหาย';

/** What lifting a block does not do (spec 6.4): under the friend page's group and the blocked list. */
export const UNBLOCK_NOTE = 'ยกเลิกการบล็อกแล้ว ต้องส่งคำขอเป็นเพื่อนใหม่ ถึงจะคุยกันได้อีก';

/** The peer's name; a deleted account has no user row, so the server sends empty names. */
export function peerDisplayName(peer: Peer): string {
  return peer.username === '' ? 'บัญชีที่ถูกลบ' : peer.profileName;
}
