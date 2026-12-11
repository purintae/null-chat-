import type { LocalMessage } from '../store';

export type TimelineItem =
  | { kind: 'date'; key: string; label: string }
  | { kind: 'unread'; key: 'unread' }
  | { kind: 'message'; key: string; id: string; groupStart: boolean };

/** Local calendar day, e.g. "2026-12-11". */
export function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** "วันนี้", "เมื่อวาน", otherwise a Thai date. */
export function dateLabel(ts: number, now: number): string {
  const today = new Date(now);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const k = dayKey(ts);
  if (k === dayKey(now)) return 'วันนี้';
  if (k === dayKey(yesterday.getTime())) return 'เมื่อวาน';
  return new Date(ts).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Same sender within this gap continues a visual group. */
export const GROUP_GAP_MS = 5 * 60_000;

type Row = Pick<LocalMessage, 'id' | 'seq' | 'senderId' | 'createdAt' | 'status'>;

/**
 * Seq of the first confirmed message from someone else that I have not read.
 * Taken once when a room opens, so the divider stays put while I read.
 */
export function firstUnreadSeq(messages: Row[], meId: string, lastReadSeq: number): number | null {
  let best: number | null = null;
  for (const m of messages) {
    if (m.status !== 'sent' || m.senderId === meId || m.seq <= lastReadSeq) continue;
    if (best === null || m.seq < best) best = m.seq;
  }
  return best;
}

/** Messages (in display order) with date separators and the "new messages" divider. */
export function buildTimeline(
  messages: Row[],
  opts: { now: number; firstUnreadSeq: number | null },
): TimelineItem[] {
  const out: TimelineItem[] = [];
  let lastDay = '';
  let dividerDone = false;
  let prev: Row | null = null;
  for (const m of messages) {
    const day = dayKey(m.createdAt);
    if (day !== lastDay) {
      lastDay = day;
      out.push({ kind: 'date', key: `date-${day}`, label: dateLabel(m.createdAt, opts.now) });
    }
    if (!dividerDone && opts.firstUnreadSeq !== null && m.status === 'sent' && m.seq === opts.firstUnreadSeq) {
      dividerDone = true;
      out.push({ kind: 'unread', key: 'unread' });
    }
    const last = out[out.length - 1];
    const groupStart =
      !prev ||
      last?.kind !== 'message' ||
      prev.senderId !== m.senderId ||
      m.createdAt - prev.createdAt >= GROUP_GAP_MS;
    out.push({ kind: 'message', key: m.id, id: m.id, groupStart });
    prev = m;
  }
  return out;
}
