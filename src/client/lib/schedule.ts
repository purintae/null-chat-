import { SCHEDULE_LATE_MS, SCHEDULE_MAX_MS, SCHEDULE_MIN_MS } from '@/shared/limits';
import type { ScheduledMessage } from '@/shared/protocol';
import { clockTime } from './format';
import { dayKey } from './timeline';

/**
 * Times of scheduled messages. `now` is `serverNow()`, from the caller, as a device clock can be minutes off;
 * days and hours are read in the device's time zone.
 */

export interface QuickTime {
  key: 'hour' | 'tonight' | 'morning';
  label: string;
  at: number;
}

/** "Tonight" is not offered when less than this is left until it. */
const TONIGHT_MARGIN_MS = 5 * 60_000;

export function quickTimes(now: number): QuickTime[] {
  const d = new Date(now);
  const atHour = (days: number, hour: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour).getTime();
  const tonight = atHour(0, 20);
  // Before six the night is not over: the morning meant is the one of this day.
  const early = d.getHours() < 6;
  return [
    // `serverNow()` can have half a millisecond, which the server refuses in a time.
    { key: 'hour', label: 'อีก 1 ชั่วโมง', at: Math.round(now) + 3_600_000 },
    ...(tonight - now >= TONIGHT_MARGIN_MS ? [{ key: 'tonight', label: 'คืนนี้', at: tonight } as const] : []),
    { key: 'morning', label: early ? 'เช้านี้' : 'พรุ่งนี้เช้า', at: atHour(early ? 0 : 1, 8) },
  ];
}

/** Written out: newer date data calls Wednesday's short name "พุธ", and the app says "พ.". */
const WEEKDAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

/** "วันนี้ 20:00", "พ. 30 ธ.ค. 08:00"; another year has its number (Buddhist era). */
export function timeLabel(at: number, now: number): string {
  if (dayKey(at) === dayKey(now)) return `วันนี้ ${clockTime(at)}`;
  const d = new Date(at);
  const date = d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
  const year = d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear() + 543}`;
  return `${WEEKDAYS[d.getDay()]} ${date}${year} ${clockTime(at)}`;
}

/** What the sender is told once their words are scheduled. */
export function scheduledText(at: number, now: number): string {
  const label = timeLabel(at, now);
  // "วันนี้" goes on from the word before it; the short name of a day would not read as one.
  return `ตั้งเวลาส่ง${label.startsWith('วันนี้') ? '' : ' '}${label} แล้ว`;
}

export function timeAllowed(at: number, now: number): boolean {
  return at - now >= SCHEDULE_MIN_MS && at - now <= SCHEDULE_MAX_MS;
}

/** The value of a `datetime-local` field, to the minute. */
export function toInput(at: number): string {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Null for a field that is empty or not filled in completely. */
export function fromInput(value: string): number | null {
  // Without a zone, this form is read as the device's own time.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)) return null;
  const at = new Date(value).getTime();
  return Number.isNaN(at) ? null : at;
}

/** The bar over the composer: what can not be sent, then what is being tried after its time, then what waits. `items` is not empty. */
export function barText(items: readonly ScheduledMessage[], now: number): { text: string; failed: boolean } {
  const failed = items.filter((m) => m.state === 'failed').length;
  if (failed > 0) return { text: `ส่งไม่ได้ ${failed} ข้อความ`, failed: true };
  const late = items.filter((m) => m.state !== 'waiting').length;
  if (late > 0) return { text: `กำลังลองส่ง ${late} ข้อความ`, failed: false };
  const next = Math.min(...items.map((m) => m.sendAt));
  return { text: `รอส่ง ${items.length} ข้อความ · ถัดไป${timeLabel(next, now)}`, failed: false };
}

/** `trying`: past its time and being tried again; `checking`: too late to send, the room has not said if it has it. */
export function rowState(m: ScheduledMessage, now: number): 'waiting' | 'trying' | 'checking' | 'failed' {
  if (m.state === 'failed' || m.state === 'waiting') return m.state;
  return now - m.sendAt > SCHEDULE_LATE_MS ? 'checking' : 'trying';
}
