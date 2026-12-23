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
  let messages: Map<string, LocalMessage> | null = null;
  for (const [id, m] of state.messages) {
    const next = withoutFiles(m, userId, urls);
    if (next !== m) (messages ??= new Map(state.messages)).set(id, next);
  }
  // A pinned message is kept a second time, and may not be loaded at all.
  const { pins } = state;
  let copies: Record<string, LocalMessage> | null = null;
  for (const [id, m] of Object.entries(pins?.copies ?? {})) {
    const next = withoutFiles(m, userId, urls);
    if (next !== m) (copies ??= { ...pins!.copies })[id] = next;
  }
  if (!messages && !copies) return { state, urls };
  return { state: { ...state, ...(messages && { messages }), ...(copies && { pins: { ...pins!, copies } }) }, urls: [...new Set(urls)] };
}

/** One message without the files `userId` sent with it (their addresses go in `urls`); the same object when it has none. */
function withoutFiles(m: LocalMessage, userId: string, urls: string[]): LocalMessage {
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
