import { Search, X } from 'lucide-react';
import { FOCUS_RING } from './Button';

/**
 * A plain search box (not glass, spec 7.1 / 6.4): 44 px capsule on `surface` (placeholder 4.7:1 and
 * up, both themes), a search icon and our own clear button (the native one can't take tokens).
 * Filters as you type; Escape clears.
 */
export function SearchField({ value, onChange, label }: { value: string; onChange(v: string): void; label: string }) {
  return (
    <div className="relative flex items-center">
      <Search aria-hidden className="pointer-events-none absolute left-3.5 size-[18px] text-sub" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && value !== '') {
            event.preventDefault();
            onChange('');
          }
        }}
        aria-label={label}
        placeholder="ค้นหา"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className={`h-11 w-full min-w-0 appearance-none rounded-full bg-surface pr-11 pl-10 text-body text-ink placeholder:text-placeholder [&::-webkit-search-cancel-button]:hidden ${FOCUS_RING}`}
      />
      {value !== '' && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="ล้างคำค้นหา"
          className={`absolute right-1.5 flex size-8 cursor-pointer items-center justify-center rounded-full text-sub hover:bg-chip ${FOCUS_RING}`}
        >
          <X aria-hidden className="size-[18px]" />
        </button>
      )}
    </div>
  );
}
