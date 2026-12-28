import { FileText, Image, Link, LoaderCircle, RefreshCw, Video, type LucideIcon } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { SEARCH_MIN } from '@/shared/limits';
import { rovingTarget } from '../../lib/messageActions';
import { distanceFromBottom } from '../../lib/room';
import { rowLines, type RowLine } from '../../lib/search';
import { viewerStamp } from '../../lib/viewer';
import type { LocalMessage } from '../../store';
import { Button } from '../../ui/Button';
import { ROW_PRESSABLE } from '../../ui/ListRow';
import { Pieces } from '../../ui/Marked';
import { scrollInList, useResize } from './layout';
import type { RoomSearch } from './useRoomSearch';

export const SEARCH_OFFLINE = 'ออฟไลน์อยู่ ค้นหาได้เมื่อกลับมาออนไลน์';
export const SEARCH_FAILED = 'ค้นหาไม่สำเร็จ';

/** This close to the end of the list the results after it are asked for. */
const LOAD_MORE_PX = 300;

/** Clear of the header, the keyboard and the home indicator, as the room's own list (LIST_SPACE). */
const SPACE: CSSProperties = {
  paddingTop: 'calc(var(--bar-top, 0px) + var(--vv-top, 0px))',
  paddingBottom: 'calc(var(--kb, 0px) + var(--safe-b, env(safe-area-inset-bottom)) + 8px)',
  scrollPaddingTop: 'calc(var(--bar-top, 0px) + var(--vv-top, 0px))',
  scrollPaddingBottom: 'calc(var(--kb, 0px) + var(--safe-b, env(safe-area-inset-bottom)))',
};

/** What a line's icon says: the kind of thing the words were found in, or came with. */
const KIND: Record<'image' | 'video' | 'file' | 'link', { icon: LucideIcon; label: string }> = {
  image: { icon: Image, label: 'รูป' },
  video: { icon: Video, label: 'วิดีโอ' },
  file: { icon: FileText, label: 'ไฟล์' },
  link: { icon: Link, label: 'ลิงก์' },
};
const kindOf = (line: RowLine, m: LocalMessage) => {
  const kind = line.kind === 'text' ? m.attachments[0]?.kind : line.kind;
  return kind && KIND[kind];
};

/** One result: who and when, then where the words are. Memoized: a key in the field draws none of them again. */
const Row = memo(function Row({
  message,
  words,
  who,
  current,
  busy,
  onGo,
}: {
  message: LocalMessage;
  words: string[];
  who: string;
  /** The room was taken to it last. */
  current: boolean;
  /** On the way to it. */
  busy: boolean;
  onGo(id: string, viaKeyboard: boolean): void;
}) {
  const lines = useMemo(() => rowLines(message, words).map((line) => ({ ...line, of: kindOf(line, message) })), [message, words]);
  const when = viewerStamp(message.createdAt, Date.now());
  const label = [who, when, ...lines.flatMap(({ of, pieces }) => [of?.label, pieces.map((p) => p.text).join('')])].filter(Boolean).join(' ');
  return (
    <li>
      <button
        type="button"
        aria-label={label}
        aria-current={current || undefined}
        aria-busy={busy || undefined}
        onClick={(e) => onGo(message.id, e.currentTarget.matches(':focus-visible'))}
        className={`relative flex w-full flex-col gap-[2px] px-[16px] py-[12px] text-left ${ROW_PRESSABLE}`}
      >
        {current && <span aria-hidden className="absolute inset-y-[12px] left-[4px] w-[3px] rounded-full bg-ink" />}
        {/* With large text the time goes under a name that would be cut to nothing. */}
        <span className="flex w-full flex-wrap items-baseline gap-x-[8px]">
          <span className="min-w-0 flex-1 basis-[80px] truncate text-secondary font-bold text-ink">{who}</span>
          {busy && <LoaderCircle aria-hidden className="size-[16px] shrink-0 self-center text-sub motion-safe:animate-spin" />}
          <time dateTime={new Date(message.createdAt).toISOString()} className="shrink-0 text-caption text-sub">
            {when}
          </time>
        </span>
        {lines.map(({ of, pieces }, i) => (
          // The lines stand far enough apart, and the last px is clipped, so the tall marks of a third line do not show.
          // Those of the first line need 2 px over it, which move nothing.
          <span key={i} className="flex w-full items-start gap-[6px] text-secondary leading-[1.6] text-ink">
            {of && <of.icon aria-hidden className="mt-[0.27em] size-[1.07em] shrink-0 text-sub" />}
            <span className="-mt-[2px] line-clamp-2 min-w-0 pt-[2px] [clip-path:inset(0_0_1px)] [overflow-wrap:anywhere]">
              <Pieces pieces={pieces} />
            </span>
          </span>
        ))}
      </button>
    </li>
  );
});

/** Every row, in order. */
const rowButtons = () => [...document.querySelectorAll<HTMLElement>('[data-search-results] li > button')];

/** ArrowDown in the search field; false when there is no row to go to. */
export function focusFirstRow(): boolean {
  const first = rowButtons()[0];
  first?.focus();
  return first !== undefined;
}

/** ArrowUp, ArrowDown, Home and End along the rows, as along the room's messages. */
function onListKey(e: KeyboardEvent<HTMLUListElement>) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const all = rowButtons();
  const next = rovingTarget(e.key, all.indexOf(e.target as HTMLElement), all.length);
  if (next === null) return;
  e.preventDefault();
  // Native focus scrolls the list just enough, kept clear of the bars by its scroll padding.
  all[next]!.focus();
}

function Note({ children }: { children: ReactNode }) {
  return <p className="px-[16px] py-[32px] text-center text-secondary text-sub [overflow-wrap:anywhere]">{children}</p>;
}

/**
 * The results, over the room's messages and composer (message search spec 2, 3), or in their place what there is
 * to say. It lies under the header, whose scroll edge follows this list while it is up (`onTop`).
 */
export function SearchResults({
  search,
  field,
  meId,
  peerName,
  going,
  onGo,
  onTop,
}: {
  search: RoomSearch;
  /** The search's own field, in the header. */
  field: RefObject<HTMLInputElement | null>;
  meId: string;
  peerName: string;
  /** The result being gone to: until it is there no other can be. */
  going: string | null;
  onGo(id: string, viaKeyboard: boolean): void;
  /** Whether the list stands at its very top. */
  onTop(atTop: boolean): void;
}) {
  const { phase, rows, words, more, at, listPlace } = search;
  const list = useRef<HTMLDivElement>(null);

  const latest = useRef({ going, onGo });
  useLayoutEffect(() => {
    latest.current = { going, onGo };
  });
  // One function for as long as the list is up, or every row would be drawn at every key.
  const go = useCallback((id: string, viaKeyboard: boolean) => {
    if (latest.current.going === null) latest.current.onGo(id, viaKeyboard);
  }, []);

  /** Where the list stands to show the row that was visited, until the reader scrolls it. */
  const shown = useRef<number | null>(null);
  function showVisited() {
    const el = list.current!;
    const row = el.querySelector<HTMLElement>('[aria-current]');
    if (row) scrollInList(el, row, 'nearest');
    shown.current = el.scrollTop;
  }
  // The same list again, after a result was looked at: where the reader left it, but with that result's row in
  // view, which may be many steps from there. Other words: from its top.
  useLayoutEffect(() => {
    const el = list.current!;
    const again = listPlace.current.words === words;
    el.scrollTop = again ? listPlace.current.top : 0;
    if (again) showVisited();
    else shown.current = null;
    onTop(el.scrollTop <= 0);
    return () => void (listPlace.current = { words, top: el.scrollTop });
  }, [words, listPlace, onTop]);
  // The keyboard that comes with the field takes its room from the list a moment later.
  useResize(list, () => {
    if (list.current!.scrollTop === shown.current) showVisited();
  });

  // After a failure only its button asks again.
  function loadNext() {
    if (more && phase === 'ready' && distanceFromBottom(list.current!) < LOAD_MORE_PX) void search.loadMore();
  }
  // Without a scroll too: rows can go away until the end shows.
  useEffect(loadNext, [rows, more, phase]);

  // The button goes away with the failure, and the focus would go with it. A tap leaves it in the list: in the
  // field it would bring the phone's keyboard up.
  function retry(e: MouseEvent<HTMLElement>) {
    const place = e.currentTarget.matches(':focus-visible') ? field.current : list.current;
    place?.focus({ preventScroll: true });
    search.retry();
  }

  const searching = rows.length === 0 ? phase === 'loading' || (phase === 'ready' && more) : phase === 'ready' && more;
  return (
    <div
      ref={list}
      data-search-results
      tabIndex={-1}
      aria-busy={phase === 'loading' || undefined}
      onScroll={(e) => {
        onTop(e.currentTarget.scrollTop <= 0);
        loadNext();
      }}
      style={SPACE}
      className="absolute inset-0 z-10 overflow-x-clip overflow-y-auto overscroll-contain bg-bg outline-none"
    >
      {phase === 'offline' && <Note>{SEARCH_OFFLINE}</Note>}
      {phase === 'short' && <Note>{`พิมพ์อย่างน้อย ${SEARCH_MIN} ตัวอักษร`}</Note>}
      {phase === 'ready' && rows.length === 0 && !more && <Note>{`ไม่พบข้อความที่ตรงกับ “${search.query.trim()}”`}</Note>}
      {rows.length > 0 && (
        <ul role="list" onKeyDown={onListKey} className="divide-y divide-line">
          {rows.map((m) => (
            <Row key={m.id} message={m} words={words} who={m.senderId === meId ? 'คุณ' : peerName} current={at === m.id} busy={going === m.id} onGo={go} />
          ))}
        </ul>
      )}
      {searching && <LoaderCircle aria-hidden className="mx-auto my-[32px] size-[20px] text-sub motion-safe:animate-spin" />}
      {phase === 'failed' && (
        <div className="flex flex-col items-center px-[16px] py-[32px]">
          <p className="text-secondary text-sub">{SEARCH_FAILED}</p>
          <Button kind="secondary" size="md" icon={RefreshCw} label="ลองใหม่" onClick={retry} className="mt-[12px] min-h-[44px]" />
        </div>
      )}
    </div>
  );
}
