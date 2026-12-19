import { GlassScope } from '../ui/GlassScope';
import { Search } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { GlassDialog, GlassDialogContent, GlassDialogTitle } from '@/components/liquid-glass/glass-dialog';
import { matchRooms, type SwitchEntry } from '../lib/quickSwitch';
import { Avatar } from '../ui/Avatar';

/** A key cap ("esc", "Enter", the arrows): a small outlined box in the line's own colour. */
function Key({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-[6px] border border-line px-[5px] font-[inherit] text-meta text-sub">{children}</kbd>
  );
}

/**
 * Cmd/Ctrl+K (desktop spec 7.2, Figma draft 3 C3–C4): a 560 px box near the top of the window over
 * the kit's dim (GlassDialog: the focus trap, Esc and the backdrop are the kit's). The field is a
 * combobox over one group, "แชท": every room in the chats list's order before anything is typed,
 * then the rooms whose name or username holds the query (closed ones too). ↑ ↓ move the selection
 * (stopping at either end), Enter or a click opens the room (`onOpen`; the caller closes the box),
 * Esc closes it (`onClose`, once the kit's closing motion is done).
 * Rendered only while open; focus goes back to what had it when it opened (the composer keeps its draft).
 */
export function QuickSwitcher({ entries, onOpen, onClose }: { entries: SwitchEntry[]; onOpen(roomId: string): void; onClose(): void }) {
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('');
  /** The selected room; none picked (or one no longer in the results) is the first result. */
  const [picked, setPicked] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const listId = `${id}-list`;
  const optionId = (roomId: string) => `${id}-room-${roomId}`;

  const results = matchRooms(entries, query);
  const at = Math.max(0, results.findIndex((r) => r.roomId === picked));
  const current = results[at] ?? null;

  // Keep the selected row in view as the arrows move it through a long list.
  const currentId = current?.roomId;
  useEffect(() => {
    if (currentId === undefined) return;
    document.getElementById(`${id}-room-${currentId}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [id, currentId]);

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = results[Math.min(results.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) setPicked(next.roomId);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (current) onOpen(current.roomId);
    }
  }

  return (
    <GlassDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setOpen(false);
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <GlassDialogContent
        data-quick-switcher=""
        initialFocus={() => input.current}
        // Near the top, not in the middle: the list grows downwards as it fills (Figma C3).
        className="mt-[96px]! max-h-[calc(100dvh-128px)]! w-[min(560px,calc(100%-32px))]! gap-0! rounded-[24px]! p-0!"
      >
        <GlassScope />
        <GlassDialogTitle className="sr-only">ไปที่แชท</GlassDialogTitle>
        <div className="flex h-[56px] shrink-0 items-center gap-[12px] border-b border-line px-[16px]">
          <Search aria-hidden className="size-[20px] shrink-0 text-sub" />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-label="ไปที่แชท"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={current ? optionId(current.roomId) : undefined}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPicked(null);
            }}
            onKeyDown={onKeyDown}
            placeholder="ไปที่แชท…"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            className="h-full min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-placeholder"
          />
          <span aria-hidden>
            <Key>esc</Key>
          </span>
        </div>
        <div className="min-h-0 overflow-y-auto p-[8px]">
          {results.length > 0 && (
            <p aria-hidden className="px-[8px] pt-[4px] pb-[6px] text-caption font-bold text-sub">
              แชท
            </p>
          )}
          <ul id={listId} role="listbox" aria-label="แชท">
            {results.map((r) => {
              const selected = r === current;
              return (
                // A row is chosen with the pointer or the keys from the field; focus stays in the field.
                <li
                  key={r.roomId}
                  id={optionId(r.roomId)}
                  role="option"
                  aria-selected={selected}
                  onPointerMove={() => {
                    if (!selected) setPicked(r.roomId);
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onOpen(r.roomId)}
                  className={`flex h-[56px] cursor-pointer items-center gap-[12px] rounded-[12px] px-[8px] ${selected ? 'bg-chip' : ''}`}
                >
                  <Avatar name={r.name} avatarId={r.avatarId ?? null} size={40} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body leading-[22px] font-bold text-ink">{r.name}</span>
                    {r.preview !== undefined && <span className="truncate text-secondary leading-[20px] text-sub">{r.preview}</span>}
                  </span>
                  {selected && (
                    <span aria-hidden className="shrink-0">
                      <Key>Enter</Key>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {results.length === 0 && query.trim() !== '' && (
            <p className="px-[8px] py-[16px] text-center text-secondary text-sub">ไม่พบแชทที่ชื่อตรงกับ “{query.trim()}”</p>
          )}
        </div>
        <div className="flex h-[40px] shrink-0 items-center gap-[16px] border-t border-line px-[16px] text-caption text-sub">
          <span>
            <Key>↑</Key> <Key>↓</Key> เลือก
          </span>
          <span>
            <Key>Enter</Key> เปิด
          </span>
          <span>
            <Key>Esc</Key> ปิด
          </span>
        </div>
      </GlassDialogContent>
    </GlassDialog>
  );
}
