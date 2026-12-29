import type { Message } from '@/shared/protocol';
import { mergeMessages, mergeServerCopy, place, type LocalMessage, type RoomState } from './store';

/**
 * The stretch of a room around a message the reader went to, while it does not reach the latest messages.
 * It is kept beside `RoomState.messages`, which stays one unbroken stretch up to the newest message: the
 * chats list, the unread count and the snapshot read that one.
 *
 * Its copies, and those in `RoomState.quotes`, are kept as the server sent them. What happens to them
 * later waits in `pendingOps`, as for any message that is not in `messages`: it is put on when a copy is
 * read, and is never used up by that, because it is still needed when the message joins `messages`.
 */
export interface OldRange {
  /** The message that was gone to. */
  target: string;
  messages: Map<string, LocalMessage>;
  order: string[];
  hasOlder: boolean;
}

/** What the room shows. `old`: an older stretch, whose end is not the end of the room. */
export interface ShownList {
  messages: ReadonlyMap<string, LocalMessage>;
  order: readonly string[];
  old: boolean;
  hasOlder: boolean;
}

/** A server copy as it is kept: never older than the one that was here. */
const kept = (had: LocalMessage | null | undefined, m: Message): LocalMessage => mergeServerCopy(had ?? undefined, m, {}).message;

/**
 * A kept copy as it is now. One that nothing happened to is itself, so its row is not drawn again. A message
 * can be in `messages` too (my own that never got its answer, or one that catching up brought): its changes
 * are there then, and no longer wait.
 */
function read(s: RoomState, m: LocalMessage): LocalMessage {
  const live = s.messages.get(m.id);
  if (!live && !s.pendingOps[m.id]) return m;
  const { message } = mergeServerCopy(live, m, s.pendingOps);
  // The merge takes whatever card the copy has. The live message was told of every change to its card, and
  // none of them waits any more: only a copy from after a later edit can know better.
  return live?.status === 'sent' && (m.editedAt ?? 0) <= (live.editedAt ?? 0) ? { ...message, linkPreview: live.linkPreview } : message;
}

/** A message the server sent, as it is now; null when it was unsent. */
export function currentCopy(s: RoomState, m: Message): LocalMessage | null {
  const now = read(s, { ...m, status: 'sent' });
  return now.deletedAt === null ? now : null;
}

/** `range` with a page. Once they share a message with the latest ones it is all one stretch, and joins them. */
function withPage(s: RoomState, range: OldRange, page: Message[]): RoomState {
  const messages = new Map(range.messages);
  let { order } = range;
  for (const m of page) {
    messages.set(m.id, kept(messages.get(m.id), m));
    order = place(messages, order, m.id);
  }
  // Only a shared message tells: `seq` has gaps, so two stretches that touch look like two that do not.
  if (order.some((id) => s.messages.get(id)?.status === 'sent')) {
    return mergeMessages(closeRange(s), [...messages.values()].map((m) => read(s, m)));
  }
  return { ...s, range: { ...range, messages, order } };
}

/** Shows the page around `target`, in place of any older stretch that was open. */
export function openRange(s: RoomState, target: string, page: Message[], hasOlder: boolean): RoomState {
  return withPage(s, { target, messages: new Map(), order: [], hasOlder }, page);
}

/** A page before or after the older stretch; `hasOlder` comes with one before it. Nothing once it is closed. */
export function growRange(s: RoomState, page: Message[], hasOlder?: boolean): RoomState {
  return s.range ? withPage(s, { ...s.range, hasOlder: hasOlder ?? s.range.hasOlder }, page) : s;
}

export function closeRange(s: RoomState): RoomState {
  const { range, ...rest } = s;
  return range ? rest : s;
}

/** The older stretch while one is open, else the latest messages (`liveHasMore`: there are older ones to load). */
export function shownList(s: RoomState, liveHasMore: boolean): ShownList {
  const { range } = s;
  if (!range) return { messages: s.messages, order: s.order, old: false, hasOlder: liveHasMore };
  const messages = new Map(range.order.map((id) => [id, read(s, range.messages.get(id)!)]));
  return { messages, order: range.order, old: true, hasOlder: range.hasOlder };
}

/** A message this device has anywhere. Null: the room has no such message. Undefined: not known. */
export function findMessage(s: RoomState, id: string): LocalMessage | null | undefined {
  const m = s.range?.messages.get(id) ?? s.quotes?.[id];
  return s.messages.get(id) ?? (m && read(s, m));
}

/** The server's answer about originals that were `asked` for: one it did not find is not asked for again. */
export function takeQuotes(s: RoomState, asked: string[], found: Message[]): RoomState {
  const quotes = { ...s.quotes };
  for (const id of asked) quotes[id] ??= null;
  for (const m of found) quotes[m.id] = kept(quotes[m.id], m);
  return { ...s, quotes };
}

/** Keeps a message of the older stretch for the quotes of it, which outlive the stretch. */
export function keepQuote(s: RoomState, id: string): RoomState {
  const m = s.range?.messages.get(id);
  return m ? takeQuotes(s, [], [m]) : s;
}

/** The originals to ask for: those of the shown replies (an unsent one shows no quote), and `also` (the one being replied to). */
export function missingQuotes(s: RoomState, shown: { messages: ReadonlyMap<string, Message> }, also: string | null): string[] {
  const ids = [also];
  for (const m of shown.messages.values()) if (m.deletedAt === null) ids.push(m.replyToId);
  return [...new Set(ids)].filter((id): id is string => !!id && findMessage(s, id) === undefined);
}

/** The originals to ask for before a page joins the room, for the quotes that come with it. */
export function pageQuotes(s: RoomState, page: Message[]): string[] {
  const messages = new Map(page.map((m) => [m.id, m]));
  return missingQuotes(s, { messages }, null).filter((id) => !messages.has(id));
}
