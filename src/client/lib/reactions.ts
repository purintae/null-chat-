import { setReaction, type Reaction, type ReactionChange } from '@/shared/reactions';
import { currentCopy } from '../oldRange';
import type { LocalMessage, RoomState } from '../store';
import { safeStorage } from './storage';
import { accountKeyPrefix } from '../local/db';

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🔥', '😢', '🙏'];
export const EMPTY: Reaction[] = [];

export function grouped(items: Reaction[]) {
  const groups = new Map<string, Reaction[]>();
  for (const r of items) {
    const group = groups.get(r.emoji);
    if (group) group.push(r);
    else groups.set(r.emoji, [r]);
  }
  return groups;
}

/** Reserve the space for +N only if the complete row does not fit. */
export function fitPills(width: number, sizes: number[], gap: number, more: (hidden: number) => number) {
  let used = 0;
  let count = 0;
  for (let i = 0; i < sizes.length; i++) {
    used += sizes[i]! + (i ? gap : 0);
    if (used > width) break;
    const left = sizes.length - i - 1;
    if (!left || used + gap + more(left) <= width) count = i + 1;
  }
  return count;
}

export function recentEmoji(userId: string, add?: string): string[] {
  const storage = safeStorage('local');
  const key = accountKeyPrefix(userId) + 'recent-emoji';
  try {
    const raw: unknown = JSON.parse(storage.getItem(key) ?? '[]');
    const list: string[] = Array.isArray(raw) ? raw.filter(e => typeof e === 'string' && e.length <= 64) : [];
    if (add) {
      const next = [add, ...list.filter(e => e !== add)].slice(0, 24);
      storage.setItem(key, JSON.stringify(next));
      return next;
    }
    return list;
  } catch {
    return [];
  }
}

export interface Intent extends ReactionChange { room: string; id: string }

/** Project pending writes over confirmed messages, never into the persisted snapshot. */
export function projectReactions(states: Record<string, RoomState>, pending: Intent[]) {
  if (!pending.length) return states;
  const out = { ...states };
  for (const intent of pending) {
    const { room, id } = intent;
    const current = out[room];
    if (!current) continue;
    const { range } = current;
    const old = range?.messages.get(id);
    // Over the events that wait for it in an older stretch: it keeps their version, so they are not put on again.
    const message = old ? currentCopy(current, old) : current.messages.get(id);
    if (!message || message.deletedAt !== null) continue;
    const items = setReaction(message.reactions?.items ?? [], intent, Number.MAX_SAFE_INTEGER);
    const next: LocalMessage = {...message, reactions: { version: message.reactions?.version ?? 0, items }};
    out[room] = old
      ? { ...current, range: { ...range!, messages: new Map(range!.messages).set(id, next) } }
      : { ...current, messages: new Map(current.messages).set(id, next) };
  }
  return out;
}
