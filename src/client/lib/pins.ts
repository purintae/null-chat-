import type { PinRef } from '@/shared/protocol';
import type { LocalMessage, PinnedState } from '../store';
import { messageSnippet, viewAttachments } from './media';

/** Which pin the bar shows (by message id), and the pins it has seen, so that a new one can be told apart. */
export interface Cycle {
  shown: string;
  known: string[];
}

/**
 * The bar over the room's pins as they are now (oldest pin first): a pin that was not there before shows at
 * once; else it stays where it is, or goes to the newest one left when its pin is gone. Null without pins.
 */
export function cycleOn(prev: Cycle | null, items: readonly PinRef[]): Cycle | null {
  const known = items.map((p) => p.messageId);
  const newest = known.at(-1);
  if (newest === undefined) return null;
  const stay = prev !== null && known.includes(prev.shown) && known.every((id) => prev.known.includes(id));
  if (stay && known.length === prev.known.length) return prev;
  return { shown: stay ? prev.shown : newest, known };
}

/** After a visit: the one pinned before it, and from the oldest round to the newest. */
export function cycleNext(c: Cycle, items: readonly PinRef[]): Cycle {
  const i = items.findIndex((p) => p.messageId === c.shown);
  return i < 0 ? c : { ...c, shown: items.at(i - 1)!.messageId };
}

/** How long the bar looks for a message in older pages before the sheet shows it instead. */
export const PIN_JUMP_MS = 3_000;

/** Why the list can not be scrolled to a pinned message, and what the sheet says about it. */
export type Miss = 'old' | 'offline' | 'slow';
export const MISS_TEXT: Record<Miss, string> = {
  old: 'ข้อความนี้เก่าเกินกว่าจะเลื่อนไปหาในแชทได้',
  offline: 'ออฟไลน์อยู่ จึงเลื่อนไปหาในแชทไม่ได้',
  slow: 'ยังเลื่อนไปหาข้อความนี้ในแชทไม่ได้',
};

/** Enough for the widest bar; the rest of a long message is never put on the page. */
const BAR_TEXT_MAX = 120;

/** A pinned message in one line: its words, else what its files are. */
export function pinText(m: LocalMessage | undefined): string {
  if (!m) return 'กำลังโหลดข้อความ';
  const words = messageSnippet({ text: m.text, attachments: [] }, BAR_TEXT_MAX);
  if (words !== '') return words;
  return viewAttachments(m).some((a) => a.gone) ? 'ไฟล์นี้ถูกลบแล้ว' : messageSnippet(m, BAR_TEXT_MAX);
}

export function pinnedByText(by: string, meId: string, peerName: string, peerDeleted: boolean): string {
  if (by === meId) return 'คุณปักไว้';
  // A name is set off by a space; "บัญชีที่ถูกลบ" is a Thai phrase and reads on.
  return `${peerName}${peerDeleted ? '' : ' '}ปักไว้`;
}

/** What the friend just did to the pins, for a screen reader. */
export function pinChangeText(c: NonNullable<PinnedState['change']>, peerName: string): string {
  return `${peerName} ${{ pin: 'ปักหมุดข้อความ', swap: 'เปลี่ยนหมุด', unpin: 'เอาหมุดออก' }[c.kind]}`;
}
