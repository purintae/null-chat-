import { FORWARDED } from '@/shared/forward';
import type { RoomSummary } from '@/shared/protocol';
import type { LocalMessage, RoomState } from '../store';
import { fileUrl } from './media';

/** The other side of a direct room whose account was deleted (the server then sends an empty username), else null. */
export function deletedPeer(room: RoomSummary | undefined): string | null {
  return room?.kind === 'direct' && room.peer?.username === '' ? room.peer.userId : null;
}

/**
 * Deleting an account deletes the files it uploaded, but a device that showed one still holds it: a thumb
 * in IndexedDB, and the file in the browser's cache for a year. This marks those messages (`filesGone`, and
 * no blurred placeholder), so no picture is drawn or stored again, and lists the `urls` for `forgetCopies`.
 * Text stays, and so do pins of these messages: their copies lose the files too. A forwarded file is left
 * alone: it may be someone else's, it is never kept on the device, and the server is asked each time it
 * shows. The same `state` comes back when there is nothing to mark.
 */
export function withoutFilesOf(state: RoomState, userId: string | null): { state: RoomState; urls: string[] } {
  const urls: string[] = [];
  if (userId === null) return { state, urls };
  const { pins, range, quotes } = state;
  /** The messages that change, by id; null when none does. */
  const marked = (all: Iterable<[string, LocalMessage | null]> = []) => {
    const out = new Map<string, LocalMessage>();
    for (const [id, m] of all) {
      const next = m && withoutFiles(m, userId, urls);
      if (next && next !== m) out.set(id, next);
    }
    return out.size > 0 ? out : null;
  };
  const messages = marked(state.messages);
  // Some messages are kept apart from the list: pinned ones (a second time), an older stretch, quotes' originals.
  const copies = marked(Object.entries(pins?.copies ?? {}));
  const old = marked(range?.messages);
  const originals = marked(Object.entries(quotes ?? {}));
  // A card that came later for one of the last two waits in `pendingOps` until it is read: its picture goes too.
  let { pendingOps } = state;
  for (const [id, op] of Object.entries(pendingOps)) {
    const m = range?.messages.get(id) ?? quotes?.[id];
    if (!m || !op.preview) continue;
    const { linkPreview: preview } = withoutFiles({ ...m, attachments: [], linkPreview: op.preview }, userId, urls);
    if (preview !== op.preview) pendingOps = { ...pendingOps, [id]: { ...op, preview } };
  }
  if (!messages && !copies && !old && !originals && pendingOps === state.pendingOps) return { state, urls };
  return {
    state: {
      ...state,
      pendingOps,
      ...(messages && { messages: new Map([...state.messages, ...messages]) }),
      ...(copies && { pins: { ...pins!, copies: { ...pins!.copies, ...Object.fromEntries(copies) } } }),
      ...(old && { range: { ...range!, messages: new Map([...range!.messages, ...old]) } }),
      ...(originals && { quotes: { ...quotes, ...Object.fromEntries(originals) } }),
    },
    urls: [...new Set(urls)],
  };
}

/** One message without the files `userId` sent with it (their addresses go in `urls`); the same object when it has none. */
export function withoutFiles(m: LocalMessage, userId: string, urls: string[]): LocalMessage {
  if (m.senderId !== userId || m.flags & FORWARDED) return m;
  const files = m.filesGone ? [] : m.attachments;
  const card = m.linkPreview?.image ?? null;
  if (files.length === 0 && !card) return m;
  for (const a of files) urls.push(fileUrl(a.id), ...(a.hasThumb ? [`${fileUrl(a.id)}/thumb`] : []));
  if (card) urls.push(fileUrl(card.id));
  return {
    ...m,
    ...(files.length > 0 ? { filesGone: true as const, attachments: files.map((a) => ({ ...a, placeholder: null })) } : {}),
    ...(m.linkPreview ? { linkPreview: { ...m.linkPreview, image: null } } : {}),
  };
}

const asked = new Set<string>();
let last: Promise<unknown> = Promise.resolve();

/**
 * Has the browser drop its own copies of files the server no longer has: a `reload` skips the cache on the
 * way out and puts the answer (a 404) in the copy's place. One at a time, each once a session. Best effort:
 * a copy that is missed is still never shown.
 */
export function forgetCopies(urls: readonly string[]): void {
  for (const url of urls) {
    if (asked.has(url)) continue;
    asked.add(url);
    last = last.then(async () => {
      try {
        await (await fetch(url, { cache: 'reload', credentials: 'same-origin' })).arrayBuffer();
      } catch {
        asked.delete(url); // offline: asked again when the room next loads from the server
      }
    });
  }
}
