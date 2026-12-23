import { useMemo, type RefObject } from 'react';
import { LOOKUP_MAX } from '@/shared/limits';
import { api, ApiError } from './api';
import { closeRange, growRange, keepQuote, openRange, takeQuotes } from './oldRange';
import type { RoomActions, RoomMeta } from './rooms';
import { mergeMessages, type RoomState } from './store';

/** Messages asked for at a time. */
export const PAGE = 50;

type Change = (s: RoomState) => RoomState;
type Travel = Pick<RoomActions, 'goTo' | 'loadOlder' | 'loadNewer' | 'toLatest' | 'loadQuotes' | 'keepQuote'>;

/**
 * Going to any message of a room, and on from there both ways. A page goes only into the stretch it was asked
 * for: nowhere once the room was loaded again (`loadToken`) or the reader is in another one, and that is no
 * failure. An answer that was cut short comes as null (api.ts): it throws here, as any that did not come.
 */
export function useRoomTravel({ current, update, setMeta, loadToken }: {
  current(roomId: string): RoomState | undefined;
  update(roomId: string, fn: Change): RoomState;
  setMeta(roomId: string, patch: Partial<RoomMeta>): void;
  loadToken: RefObject<Record<string, number>>;
}): Travel {
  return useMemo(() => {
    const token = (roomId: string) => loadToken.current[roomId];
    /** Only a room that is here: `update` would make one. */
    const change = (roomId: string, fn: Change) => void (current(roomId) && update(roomId, fn));
    /** True while an older stretch is open. Once it joined the latest messages, `hasOlder` is about those. */
    const put = (roomId: string, hasOlder: boolean, fn: Change): boolean => {
      const open = !!update(roomId, fn).range;
      if (!open) setMeta(roomId, { hasMore: hasOlder });
      return open;
    };
    /** The originals being asked for. A room loaded again asks anew: the answer to the old request is dropped. */
    const asking = new Set<string>();

    return {
      async goTo(roomId, id, { signal, beforeMerge } = {}) {
        if (signal?.aborted) return 'stopped';
        const state = current(roomId);
        if (!state) return 'failed';
        if (state.messages.has(id)) {
          if (state.range) {
            beforeMerge?.();
            update(roomId, closeRange);
          }
          return 'found';
        }
        if (state.range?.messages.has(id)) return 'found';
        const loaded = token(roomId);
        try {
          const asked = api.history(roomId, { aroundId: id, limit: PAGE }, signal);
          const stop = signal && new Promise<never>((_, reject) => signal.addEventListener('abort', reject, { once: true }));
          const page = await (stop ? Promise.race([asked, stop]) : asked);
          if (signal?.aborted) return 'stopped';
          // A server that does not know `aroundId` sends the latest page: the message may be there, near its top.
          const at = page.findIndex((m) => m.id === id);
          if (at < 0 || token(roomId) !== loaded) return 'failed';
          const hasOlder = at >= PAGE / 2 || page.length >= PAGE;
          beforeMerge?.();
          put(roomId, hasOlder, (s) => openRange(s, id, page, hasOlder));
          return 'found';
        } catch (error) {
          if (signal?.aborted) return 'stopped';
          // Of a room that was loaded again meanwhile the answer says nothing.
          return error instanceof ApiError && error.status === 404 && token(roomId) === loaded ? 'missing' : 'failed';
        }
      },

      async loadOlder(roomId, beforeMerge) {
        const state = current(roomId);
        if (!state) return false;
        const { messages, order } = state.range ?? state;
        const first = messages.get(order[0] ?? '');
        // No message of the server's, or the first one there can be.
        if (first?.status !== 'sent' || first.seq <= 1) {
          put(roomId, false, (s) => growRange(s, [], false));
          return false;
        }
        const loaded = token(roomId);
        const page = await api.history(roomId, { before: first.seq, limit: PAGE });
        if (token(roomId) !== loaded || current(roomId)?.range?.order[0] !== state.range?.order[0]) return false;
        const more = page.length >= PAGE;
        beforeMerge?.();
        put(roomId, more, (s) => (s.range ? growRange(s, page, more) : mergeMessages(s, page)));
        return more;
      },

      async loadNewer(roomId, beforeMerge) {
        const range = current(roomId)?.range;
        const last = range?.messages.get(range.order.at(-1)!);
        if (!last) return false;
        const loaded = token(roomId);
        const page = await api.history(roomId, { from: last.seq, limit: PAGE });
        const now = current(roomId)?.range;
        if (!now || token(roomId) !== loaded || now.order.at(-1) !== last.id) return !!now;
        // A server that does not know `from` sends the latest page: there would be a hole before it.
        if (!page.some((m) => m.id === last.id)) throw new Error('page_apart');
        beforeMerge?.();
        return put(roomId, now.hasOlder, (s) => growRange(s, page));
      },

      toLatest: (roomId) => change(roomId, closeRange),

      async loadQuotes(roomId, ids, beforeMerge) {
        const loaded = token(roomId);
        const key = (id: string) => `${roomId}/${loaded}/${id}`;
        const wanted = [...new Set(ids)].filter((id) => !asking.has(key(id)));
        const batches: string[][] = [];
        for (let i = 0; i < wanted.length; i += LOOKUP_MAX) batches.push(wanted.slice(i, i + LOOKUP_MAX));
        await Promise.all(
          batches.map(async (batch) => {
            for (const id of batch) asking.add(key(id));
            try {
              // Spread: an answer that was cut short throws here, before anything is told of it.
              const found = [...(await api.lookup(roomId, batch))];
              if (token(roomId) !== loaded) return;
              beforeMerge?.();
              change(roomId, (s) => takeQuotes(s, batch, found));
            } catch {
              // The quote goes on saying only that there is a message; it can be asked for again.
            } finally {
              for (const id of batch) asking.delete(key(id));
            }
          }),
        );
      },

      keepQuote: (roomId, id) => change(roomId, (s) => keepQuote(s, id)),
    };
  }, [current, update, setMeta, loadToken]);
}
