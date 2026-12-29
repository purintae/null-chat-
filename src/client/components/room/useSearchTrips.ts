import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useNav } from '../../nav/NavProvider';
import { toast } from '../../ui/toast';
import { JUMP_MS, TRIP_FAILED, tripText, type Trip } from './useJump';
import { neighbours, type RoomSearch } from './useRoomSearch';

const TOAST = 'search-trip';

/** Layers that lie over the room and take an Escape before the search does. */
const OVER_SEARCH = '[role="menu"], [role="dialog"], [role="alertdialog"], dialog[open], [data-quick-switcher]';

/**
 * Going to the results of a room's search, from one to the next, and out of it again (message search spec 4 and
 * Accessibility). One trip at a time: what the reader does meanwhile gives it up, and so does the end of the
 * search or of the room. One that fails leaves the reader where they are, with a toast.
 *
 * `visit` goes to a result and tells the search once it is on screen; `leave` gives it up (both the room's).
 */
export function useSearchTrips(o: {
  search: RoomSearch;
  /** The search's own field, in the header. */
  field: RefObject<HTMLInputElement | null>;
  visit(id: string, viaKeyboard: boolean): Promise<Trip>;
  leave(): void;
  /** The search is about to close: its marks are still in the room. */
  onClose(): void;
  /** The search is closed; `viaKeyboard`: by a key. The focus may have gone with it. */
  onClosed(viaKeyboard: boolean): void;
}): {
  /** The search as the bar and the list are given it: a step out of its place gives up the trip on its way. */
  search: RoomSearch;
  /** Goes to a row of the list. */
  go(id: string, viaKeyboard: boolean): void;
  older(): void;
  newer(): void;
  canOlder: boolean;
  canNewer: boolean;
  /** Waiting for the page of results that has the next one. */
  paging: boolean;
  /** Gives up the trip on its way. */
  forget(): void;
  /** Gives the focus to the field and leaves the room as it is: the reader's own focus there brings the list. */
  focusField(): void;
} {
  const { search, field, visit, leave } = o;
  const { rows, atSeq } = search;
  const { route, interceptBack } = useNav();
  const searching = search.mode !== 'off';
  const [paging, setPaging] = useState(false);
  /** The trip on its way, and the result it goes to once that is known. */
  const way = useRef<{ to?: string } | null>(null);

  function forget() {
    way.current = null;
    setPaging(false);
    leave();
  }

  /** `find` gives the result to go to, which may have to be loaded first; undefined when it did not come. */
  async function travel(find: () => string | Promise<string | undefined>, viaKeyboard = false) {
    if (way.current) return;
    const mine: { to?: string } = {};
    way.current = mine;
    // One limit for the whole of it: the page of results and the way to the message have one of their own each.
    const limit = setTimeout(() => {
      if (way.current !== mine) return;
      forget();
      toast(TRIP_FAILED, { id: TOAST });
    }, JUMP_MS);
    try {
      // A phone's keyboard goes at the tap, and is out of the way once the message is there.
      field.current?.blur();
      const next = find();
      if (typeof next !== 'string') setPaging(true);
      const to = await next;
      if (way.current !== mine) return;
      setPaging(false);
      mine.to = to;
      const trip = to === undefined ? 'failed' : await visit(to, viaKeyboard);
      if (way.current !== mine) return;
      way.current = null;
      if (trip === 'found') toast.dismiss(TOAST);
      // The message was a result a moment ago: that it is missing now is no other news than that it did not come.
      else if (tripText(trip) !== null) toast(TRIP_FAILED, { id: TOAST });
    } finally {
      clearTimeout(limit);
    }
  }

  const near = atSeq === null ? null : neighbours(rows, atSeq);
  const nextPage = () => search.loadMore().then((all) => neighbours(all, atSeq!).older?.id);

  // Unsent, or edited into something else, on the way to it: its row is gone, and so is the reason to go there.
  useEffect(() => {
    const to = way.current?.to;
    if (to !== undefined && !rows.some((m) => m.id === to)) forget();
  }, [rows]);

  const byKey = useRef(false);
  function close(viaKeyboard = false) {
    forget();
    o.onClose();
    byKey.current = viaKeyboard;
    search.close();
  }
  const latest = useRef({ close, forget, onClosed: o.onClosed });
  useLayoutEffect(() => {
    latest.current = { close, forget, onClosed: o.onClosed };
  });

  // However it was closed: the room may be loaded again, or gone.
  useLayoutEffect(() => {
    if (!searching) return;
    return () => {
      latest.current.forget();
      toast.dismiss(TOAST);
    };
  }, [searching]);
  const wasSearching = useRef(false);
  useLayoutEffect(() => {
    if (wasSearching.current && !searching) latest.current.onClosed(byKey.current);
    wasSearching.current = searching;
    byKey.current = false;
  }, [searching]);

  // System Back closes the search, not the room; a picture over the room is a page of its own and goes first.
  const takesBack = searching && route.name !== 'viewer';
  useEffect(() => (takesBack ? interceptBack?.(() => latest.current.close()) : undefined), [takesBack, interceptBack]);

  // On the window, wherever the focus is; the composer ends its reply or its edit first.
  useEffect(() => {
    if (!searching) return;
    // Looked for before the key reaches anything: a menu that it closes may be gone by the time it is here.
    let covered = false;
    const look = (e: KeyboardEvent) => {
      if (e.key === 'Escape') covered = document.querySelector(OVER_SEARCH) !== null;
    };
    const onKey = (e: KeyboardEvent) => {
      // 229: Safari, for a key an IME has taken.
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229 || covered) return;
      e.preventDefault();
      latest.current.close(true);
    };
    window.addEventListener('keydown', look, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', look, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [searching]);

  const handing = useRef(false);
  return {
    search: {
      ...search,
      close,
      showList: () => {
        if (handing.current) return;
        forget();
        search.showList();
      },
      setQuery: (q) => {
        forget();
        search.setQuery(q);
      },
    },
    go: (id, viaKeyboard) =>
      void travel(() => {
        search.settle();
        return id;
      }, viaKeyboard),
    older: () => void travel(() => near?.older?.id ?? nextPage()),
    newer: () => near?.newer && void travel(() => near.newer!.id),
    canOlder: near !== null && (near.older !== undefined || search.more),
    canNewer: near?.newer !== undefined,
    paging,
    forget,
    focusField: () => {
      handing.current = true;
      field.current?.focus({ preventScroll: true });
      handing.current = false;
    },
  };
}
