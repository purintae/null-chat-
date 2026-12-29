import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { LOOKUP_MAX } from '@/shared/limits';
import type { Message } from '@/shared/protocol';
import { api, ApiError } from './api';
import { closeRange, growRange, keepQuote, openRange, pageQuotes, takeQuotes } from './oldRange';
import type { RoomActions, RoomMeta } from './rooms';
import { mergeMessages, type RoomState } from './store';

/** Messages asked for at a time. */
export const PAGE = 50;

/** How long a page that is here waits for the originals its quotes lack. */
const ORIGINALS_MS = 400;

type Change = (s: RoomState) => RoomState;
type Travel = Pick<RoomActions, 'goTo' | 'loadOlder' | 'loadNewer' | 'toLatest' | 'loadQuotes' | 'keepQuote'>;

/**
 * Going to any message of a room, and on from there both ways. A page goes only into the stretch it was asked
 * for: nowhere once the room was loaded again (`loadToken`) or the reader is in another one, and that is no
 * failure. An answer that was cut short comes as null (api.ts): it throws here, as any that did not come.
 */
export function useRoomTravel({ current, update, setMeta, loadToken, connected }: {
  current(roomId: string): RoomState | undefined;
  update(roomId: string, fn: Change): RoomState;
  setMeta(roomId: string, patch: Partial<RoomMeta>): void;
  loadToken: RefObject<Record<string, number>>;
  connected: boolean;
}): Travel {
  /** Which connection this is: counted before the room's own effects, which ask for quotes on a new one. */
  const connection = useRef(0);
  useLayoutEffect(() => {
    if (connected) connection.current += 1;
  }, [connected]);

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
    /** The originals being asked for, each with the end of its request. A room loaded again asks anew: the answer to the old request is dropped. */
    const asking = new Map<string, Promise<void>>();
    const keysOf = (roomId: string) => {
      const loaded = token(roomId);
      return (id: string) => `${roomId}/${loaded}/${id}`;
    };
    /**
     * The originals that did not come for a page about to join, and the connection that was on when they were asked
     * for. The room finds them missing as the page joins, and would ask for them at once: that one time it does not.
     */
    const refused = new Map<string, number>();

    const lookUp: Travel['loadQuotes'] = async (roomId, ids, beforeMerge) => {
      const loaded = token(roomId);
      const key = keysOf(roomId);
      const all = [...new Set(ids)];
      const wanted = all.filter((id) => !asking.has(key(id)));
      const ends = all.map((id) => asking.get(key(id)));
      const ask = async (batch: string[]) => {
        try {
          // Spread: an answer that was cut short throws here, before anything is told of it.
          const found = [...(await api.lookup(roomId, batch))];
          if (token(roomId) !== loaded) return;
          beforeMerge?.();
          change(roomId, (s) => takeQuotes(s, batch, found));
        } catch {
          // The quote goes on saying only that there is a message; it can be asked for again.
        }
      };
      for (let i = 0; i < wanted.length; i += LOOKUP_MAX) {
        const batch = wanted.slice(i, i + LOOKUP_MAX);
        const end = ask(batch).finally(() => batch.forEach((id) => asking.delete(key(id))));
        for (const id of batch) asking.set(key(id), end);
        ends.push(end);
      }
      await Promise.all(ends);
    };

    /**
     * Before a page joins: the originals its quotes lack, which show nothing until it does. So the list grows once
     * for a page, not once more for its quotes. A slow answer holds nothing up, and goes in by itself later.
     */
    const originalsOf = async (roomId: string, page: Message[], beforeMerge?: () => void) => {
      const lacked = () => {
        const state = current(roomId);
        return state ? pageQuotes(state, page) : [];
      };
      const ids = lacked();
      if (ids.length === 0) return;
      const key = keysOf(roomId);
      const on = connection.current;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<true>((over) => (timer = setTimeout(over, ORIGINALS_MS, true)));
      const slow = await Promise.race([lookUp(roomId, ids, beforeMerge), late]);
      clearTimeout(timer);
      // The slow ones are still being asked for, which keeps them from being asked for twice.
      if (!slow) for (const id of lacked()) refused.set(key(id), on);
    };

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

      async loadOlder(roomId, beforeMerge, rest) {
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
        const left = () => token(roomId) !== loaded || current(roomId)?.range?.order[0] !== state.range?.order[0];
        const page = await api.history(roomId, { before: first.seq, limit: PAGE });
        if (left()) return false;
        await originalsOf(roomId, page, beforeMerge);
        await rest?.();
        if (left()) {
          // It joins nothing: should its quotes show later, their originals are asked for then.
          refused.clear();
          return false;
        }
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
        /** The stretch, while it still ends where the page goes on. */
        const here = () => {
          const now = current(roomId)?.range;
          return token(roomId) === loaded && now?.order.at(-1) === last.id ? now : undefined;
        };
        const page = await api.history(roomId, { from: last.seq, limit: PAGE });
        if (!here()) return !!current(roomId)?.range;
        // A server that does not know `from` sends the latest page: there would be a hole before it.
        if (!page.some((m) => m.id === last.id)) throw new Error('page_apart');
        await originalsOf(roomId, page, beforeMerge);
        const now = here();
        if (!now) {
          refused.clear();
          return !!current(roomId)?.range;
        }
        beforeMerge?.();
        return put(roomId, now.hasOlder, (s) => growRange(s, page));
      },

      toLatest: (roomId) => change(roomId, closeRange),

      loadQuotes(roomId, ids, beforeMerge) {
        const key = keysOf(roomId);
        const wanted = ids.filter((id) => {
          const on = refused.get(key(id));
          refused.delete(key(id));
          return on !== connection.current;
        });
        return lookUp(roomId, wanted, beforeMerge);
      },

      keepQuote: (roomId, id) => change(roomId, (s) => keepQuote(s, id)),
    };
  }, [current, update, setMeta, loadToken]);
}
