import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { SEARCH_MAX } from '@/shared/limits';
import type { Message } from '@/shared/protocol';
import { matches, searchWords } from '@/shared/search';
import { api } from '../../api';
import { withoutFiles } from '../../lib/deletedFiles';
import { currentCopy } from '../../oldRange';
import type { LocalMessage, RoomState } from '../../store';

/** How long after the last key the room is searched. */
const WAIT_MS = 300;
/** How long an answer may take before the search counts as failed. */
const LIMIT_MS = 10_000;

export interface RoomSearch {
  /** `list`: the results are over the room; `at`: the room shows one of them. */
  mode: 'off' | 'list' | 'at';
  /** What is in the field. */
  query: string;
  /** The words the rows were found by, which are not always those in the field. */
  words: string[];
  /** What the field's words come to. With rows, `failed` is about the page after them. */
  phase: 'short' | 'offline' | 'loading' | 'failed' | 'ready';
  /** Newest first, as the messages are now. */
  rows: LocalMessage[];
  /** The room has more of them than `rows`. */
  more: boolean;
  /** The result that was gone to last. */
  at: string | null;
  /** Its `seq`: it goes on telling which results are older and which newer once it is none of them any more. */
  atSeq: number | null;
  /** Where the reader left the list, which is not there while the room shows a result, and the `words` it was for. */
  listPlace: RefObject<{ words: string[]; top: number }>;
  open(): void;
  /** `viaKeyboard`: it was closed with a key, whose focus has to go on somewhere. */
  close(viaKeyboard?: boolean): void;
  showList(): void;
  /**
   * The reader takes one of the rows: newer words, typed and not answered yet, are dropped, and the field has the
   * words of the rows again.
   */
  settle(): void;
  arrived(id: string): void;
  setQuery(q: string): void;
  /** Asks at once for what is typed, if it is still waiting to be asked for. */
  submit(): void;
  retry(): void;
  /** Resolves with the rows after it, the same ones when nothing came. */
  loadMore(): Promise<LocalMessage[]>;
}

/** An answer, as the server gave it. */
interface Found {
  /** Its words, as one string. */
  key: string;
  /** What was typed for it. */
  query: string;
  words: string[];
  messages: Message[];
  /** The last message the server sent, whether or not it is still here: the next page starts below it. */
  before: number | undefined;
  more: boolean;
}

/**
 * The rows of an answer: its messages with all that has happened to them since, as long as they still match.
 * An unsent one is not in `kept` either, so nothing holds on to its words.
 */
function rowsOf(found: Found, state: RoomState, gonePeer: string | null): { rows: LocalMessage[]; kept: Message[] } {
  const rows: LocalMessage[] = [];
  const kept: Message[] = [];
  for (const m of found.messages) {
    const now = currentCopy(state, m);
    if (!now) continue;
    kept.push(m);
    const shown = gonePeer === null ? now : withoutFiles(now, gonePeer, []);
    if (matches(shown, found.words)) rows.push(shown);
  }
  return { rows, kept: kept.length < found.messages.length ? kept : found.messages };
}

/** The results on either side of the one that was gone to, whether or not it still is one itself. */
export function neighbours(rows: LocalMessage[], atSeq: number): { older: LocalMessage | undefined; newer: LocalMessage | undefined } {
  return { older: rows.find((m) => m.seq < atSeq), newer: rows.filter((m) => m.seq > atSeq).at(-1) };
}

/**
 * Which of the results the room shows, counted from the newest; null while it shows none, or there are none left.
 * One that was unsent leaves its number to the next older one, if there is any.
 */
export function placeOf({ mode, rows, atSeq }: RoomSearch): number | null {
  if (mode !== 'at' || atSeq === null || rows.length === 0) return null;
  return Math.min(rows.filter((m) => m.seq > atSeq).length + 1, rows.length);
}

/** The place in the results as the bar shows it: "3/12", or "3/50+" while there are more. */
export function resultPlace(search: RoomSearch): string | null {
  const place = placeOf(search);
  return place === null ? null : `${place}/${search.rows.length}${search.more ? '+' : ''}`;
}

/** One line the server takes. Half an emoji at the cut would be found nowhere. */
const oneLine = (q: string) => q.replace(/[\r\n]+/g, ' ').slice(0, SEARCH_MAX).replace(/[\uD800-\uDBFF]$/, '');

const NO_ROWS: LocalMessage[] = [];
const NO_WORDS: string[] = [];

/**
 * Searching one room (message search spec 2, 3, 5): what is typed, what the server found, and where among the
 * results the reader is. The answers live here and nowhere else: not with the room's messages, not on the device.
 *
 * `state`: undefined while the room is not there to search (it is loaded again), which closes the search.
 * `online` is the browser's word for it, not the socket's: a search goes over HTTP, which works while the socket
 * is on its way back. `gonePeer`: the other side's account when it was deleted (its files are not shown).
 */
export function useRoomSearch(o: { roomId: string; state: RoomState | undefined; online: boolean; gonePeer: string | null }): RoomSearch {
  const { roomId, state, online, gonePeer } = o;
  const [mode, setMode] = useState<RoomSearch['mode']>('off');
  const [query, setQueryNow] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  /** The words whose search, or whose next page, failed. */
  const [failed, setFailed] = useState<string | null>(null);
  const [at, setAt] = useState<{ id: string; seq: number } | null>(null);
  const listPlace = useRef({ words: NO_WORDS, top: 0 });

  const typed = query.trim();
  // The same words are the same search, however they are spaced or written.
  const words = useMemo(() => searchWords(typed), [typed]);
  const key = words?.join(' ') ?? '';

  const { rows, kept } = useMemo(() => (found && state ? rowsOf(found, state, gonePeer) : { rows: NO_ROWS, kept: undefined }), [found, state, gonePeer]);
  if (found && kept && kept !== found.messages) setFound({ ...found, messages: kept });

  const latest = useRef({ found, state, gonePeer });
  useLayoutEffect(() => {
    latest.current = { found, state, gonePeer };
  });

  /** The wait before asking, and the one request on its way (`page`: for more of the same). */
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined);
  const request = useRef<{ stop: AbortController; page?: Promise<LocalMessage[]> } | null>(null);
  function giveUp() {
    clearTimeout(wait.current);
    wait.current = undefined;
    request.current?.stop.abort();
    request.current = null;
  }

  /** Asks for the first page of what is typed or, with `after`, for the one after those of an answer. */
  async function ask(after?: Found): Promise<void> {
    giveUp();
    const stop = new AbortController();
    request.current = { stop };
    setFailed(null);
    const limit = setTimeout(() => stop.abort('slow'), LIMIT_MS);
    try {
      const { messages, more } = await api.search(roomId, typed, after?.before, stop.signal);
      if (stop.signal.aborted) return;
      // Some of the rows before it may have gone while it was on its way.
      const had = after && latest.current.found;
      const next: Found = {
        key,
        query: after?.query ?? query,
        words: had?.words ?? words!,
        messages: had ? [...had.messages, ...messages] : messages,
        before: messages.at(-1)?.seq ?? after?.before,
        more,
      };
      latest.current.found = next;
      setFound(next);
    } catch {
      // Given up for something newer, or for nothing.
      if (stop.signal.aborted && stop.signal.reason !== 'slow') return;
      setFailed(key);
      if (!after) setFound(null);
    } finally {
      clearTimeout(limit);
      if (request.current?.stop === stop) request.current = null;
    }
  }

  // What is typed is asked for a moment after the last key, and again when the network is back.
  const here = found !== null && found.key === key;
  useEffect(() => {
    if (key === '' || !online) return;
    setFailed(null);
    if (!here) wait.current = setTimeout(() => void ask(), WAIT_MS);
    return giveUp;
  }, [key, online]);

  function loadMore(): Promise<LocalMessage[]> {
    if (!found?.more || !here || !online) return Promise.resolve(rows);
    if (request.current?.page) return request.current.page;
    const page = ask(found).then(() => {
      const now = latest.current;
      return now.found && now.state ? rowsOf(now.found, now.state, now.gonePeer).rows : NO_ROWS;
    });
    // `ask` has made its request by now.
    if (request.current) request.current.page = page;
    return page;
  }

  function retry() {
    if (here) void loadMore();
    else void ask();
  }

  function close() {
    setMode('off');
    setQueryNow('');
    setFound(null);
    setFailed(null);
    setAt(null);
  }
  const gone = state === undefined;
  useLayoutEffect(() => {
    if (gone) close();
  }, [gone]);

  const phase = !online ? 'offline' : key === '' ? 'short' : failed === key ? 'failed' : here ? 'ready' : 'loading';
  return {
    mode,
    query,
    words: found?.words ?? NO_WORDS,
    phase,
    rows,
    more: found?.more === true,
    at: at?.id ?? null,
    atSeq: at?.seq ?? null,
    listPlace,
    open: () => setMode('list'),
    close,
    showList: () => setMode('list'),
    settle: () => {
      // An answer that has only just come counts, even if its rows are not drawn yet.
      const now = latest.current.found;
      if (!now || now.key === key) return;
      giveUp();
      setQueryNow(now.query);
    },
    arrived: (id) => {
      // Not `rows`: it may be of a page that has only just come.
      const message = latest.current.found?.messages.find((m) => m.id === id);
      if (!message) return;
      setAt({ id, seq: message.seq });
      setMode('at');
    },
    setQuery: (q) => {
      const line = oneLine(q);
      setQueryNow(line);
      // The answer comes as a list.
      if (mode === 'at') setMode('list');
      // Too short to find anything: there is no answer to wait for that the old rows could stand in for.
      if (!searchWords(line)) setFound(null);
    },
    submit: () => {
      if (phase === 'failed') retry();
      else if (wait.current !== undefined) void ask();
    },
    retry,
    loadMore,
  };
}
