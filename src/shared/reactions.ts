/** Ordered by the first still-active run of an emoji, then by the actor's add cursor. */
export interface Reaction {
  userId: string;
  emoji: string;
  at: number;
  order: number;
}
export interface ReactionState {
  version: number;
  items: Reaction[];
}
export interface ReactionChange {
  actor: string;
  emoji: string;
  active: boolean;
  at: number;
}

export function setReaction(items: Reaction[], change: ReactionChange, cursor: number): Reaction[] {
  const { actor, emoji, active, at } = change;
  const index = items.findIndex(r => r.userId === actor && r.emoji === emoji);
  if ((index >= 0) === active) return items;
  if (!active) return items.filter((_, i) => i !== index);
  const order = items.find(r => r.emoji === emoji)?.order ?? cursor;
  const entry = { userId: actor, emoji, order, at };
  const next = items.findIndex(r => r.order > order);
  if (next < 0) return [...items, entry];
  return [...items.slice(0, next), entry, ...items.slice(next)];
}

export function applyReaction(state: ReactionState | undefined, change: ReactionChange, cursor: number): ReactionState {
  if (state && state.version >= cursor) return state;
  return { version: cursor, items: setReaction(state?.items ?? [], change, cursor) };
}
