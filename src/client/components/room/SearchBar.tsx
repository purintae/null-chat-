import { ChevronDown, ChevronUp, LoaderCircle, Search, X } from 'lucide-react';
import { useEffect, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from 'react';
import { SEARCH_MAX } from '@/shared/limits';
import { finePointer } from '../../lib/keyboard';
import { Button, FOCUS_RING } from '../../ui/Button';
import { SEARCH_FAILED, SEARCH_OFFLINE } from './SearchResults';
import type { RoomSearch } from './useRoomSearch';

/** The results have to stand this long before a screen reader is told of them, so not at every key. */
const STILL_MS = 1_000;

const ROUND = `flex size-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-chip active:bg-chip disabled:cursor-not-allowed disabled:bg-transparent disabled:text-placeholder ${FOCUS_RING}`;

/** What a screen reader hears of the results; '' while there is nothing to say. */
function newsOf({ mode, phase, rows, more }: RoomSearch): string {
  if (mode !== 'list') return '';
  if (phase === 'offline') return SEARCH_OFFLINE;
  if (phase === 'failed') return SEARCH_FAILED;
  if (phase !== 'ready') return '';
  if (rows.length === 0) return more ? '' : 'ไม่พบข้อความ';
  return more ? `พบมากกว่า ${rows.length} ข้อความ` : `พบ ${rows.length} ข้อความ`;
}

/** `text` once it has stood for a moment, '' while it changes. */
function useStill(text: string): string {
  const [still, setStill] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setStill(text), STILL_MS);
    return () => {
      clearTimeout(timer);
      setStill('');
    };
  }, [text]);
  return still;
}

/**
 * The room's search, in place of its title row (message search spec 2 to 4): the field, and once the room shows
 * a result, its place among them (`count`) with ˄ to an older one and ˅ to a newer one. Those move to a row of
 * their own when the field would get narrower than 120 px (a narrow phone, large text).
 *
 * The field looks like ui/SearchField. Its text is at least 16 px, or iOS zooms the page when it takes focus.
 */
export function SearchBar({
  search,
  field,
  count,
  onOlder,
  onNewer,
  canOlder,
  canNewer,
  busy,
}: {
  search: RoomSearch;
  /** The room puts the focus in it, in the tap that opens the search. */
  field: RefObject<HTMLInputElement | null>;
  count: string | null;
  onOlder(): void;
  onNewer(): void;
  canOlder: boolean;
  canNewer: boolean;
  /** On the way to a result: the arrows wait. */
  busy: boolean;
}) {
  const there = search.mode === 'at';
  const news = useStill(newsOf(search));

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    search.submit();
    // The on-screen keyboard goes, to show the results; with a real one the field stays the place to go on from.
    if (!finePointer()) e.currentTarget.blur();
  }

  // The browser drops the line breaks of what is pasted here, which would join the last and the first word of two lines.
  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const pasted = e.clipboardData.getData('text');
    if (!/[\r\n]/.test(pasted)) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setRangeText(pasted.replace(/\s+/g, ' ').trim(), el.selectionStart ?? 0, el.selectionEnd ?? 0, 'end');
    search.setQuery(el.value);
  }

  return (
    <div role="search" className="flex w-full min-w-0 items-start gap-[4px]">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-[8px] gap-y-[4px]">
        <div className="relative flex min-w-0 flex-1 basis-[120px] items-center">
          <Search aria-hidden className="pointer-events-none absolute left-[14px] size-[18px] text-sub" />
          <input
            ref={field}
            type="search"
            value={search.query}
            maxLength={SEARCH_MAX}
            onChange={(e) => search.setQuery(e.target.value, (e.nativeEvent as InputEvent).isComposing)}
            onCompositionEnd={(e) => search.setQuery(e.currentTarget.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onFocus={() => there && search.showList()}
            aria-label="ค้นหาในแชท"
            placeholder="ค้นหา"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className={`min-h-[44px] w-full min-w-0 appearance-none rounded-full bg-surface pl-[40px] text-[length:max(16px,1rem)] leading-[1.412] text-ink placeholder:text-placeholder [&::-webkit-search-cancel-button]:hidden ${there ? 'pr-[14px]' : 'pr-[44px]'} ${FOCUS_RING}`}
          />
          {!there && search.query !== '' && (
            <button
              type="button"
              aria-label="ล้างคำค้นหา"
              // The focus, and so the phone's keyboard, stays in the field.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                search.setQuery('');
                field.current?.focus({ preventScroll: true });
              }}
              className={`${ROUND} absolute right-0 text-sub`}
            >
              <X aria-hidden className="size-[18px]" />
            </button>
          )}
        </div>
        {there && (
          <div aria-busy={busy || undefined} className="ml-auto flex shrink-0 items-center">
            <span className="px-[4px] text-caption whitespace-nowrap text-sub">
              {busy ? <LoaderCircle aria-hidden className="size-[18px] motion-safe:animate-spin" /> : count}
            </span>
            {/* Not disabled while busy: that would take the focus from the one that was pressed. */}
            <button type="button" aria-label="ผลก่อนหน้า เก่ากว่า" disabled={!canOlder} onClick={() => !busy && onOlder()} className={ROUND}>
              <ChevronUp aria-hidden className="size-[22px]" />
            </button>
            <button type="button" aria-label="ผลถัดไป ใหม่กว่า" disabled={!canNewer} onClick={() => !busy && onNewer()} className={ROUND}>
              <ChevronDown aria-hidden className="size-[22px]" />
            </button>
          </div>
        )}
      </div>
      <Button kind="ghost" size="md" label="ยกเลิก" aria-label="ปิดค้นหา" onClick={search.close} capped className="min-h-[44px] px-[12px]!" />
      <p role="status" className="sr-only">
        {news}
      </p>
    </div>
  );
}
