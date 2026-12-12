import { deriveUsernameBase, validateProfileName } from '@/shared/names';
import { dayKey } from './timeline';

const pad = (n: number) => String(n).padStart(2, '0');

/** The time of day in Thai, "13:24" (a bubble's time, the viewer's). */
export function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
}

/** Chat-list timestamp: HH:mm today, "เมื่อวาน", short Thai weekday within a week, else short Thai date. */
export function listTime(ts: number, now: number): string {
  const d = new Date(ts);
  const n = new Date(now);
  if (dayKey(ts) === dayKey(now)) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const days = Math.round(
    (new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() -
      new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) /
      86_400_000,
  );
  if (days === 1) return 'เมื่อวาน';
  if (days >= 2 && days < 7) return d.toLocaleDateString('th-TH', { weekday: 'short' });
  return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
}

export function countLabel(n: number): string {
  return n > 99 ? '99+' : String(n);
}

/** What the username will look like, from the profile name typed so far; null when the name is not valid yet. */
export function usernamePreview(profileName: string): string | null {
  const v = validateProfileName(profileName);
  return v.ok ? `${deriveUsernameBase(v.value)}-••••••` : null;
}

/** m:ss, never negative. */
export function countdown(msLeft: number): string {
  const s = Math.max(0, Math.ceil(msLeft / 1000));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}
