import { LoaderCircle, Pin } from 'lucide-react';
import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { FOCUS_RING } from '../../ui/Button';
import { useShortScreen } from '../../ui/useShortScreen';

/**
 * The room's pins, one at a time, under its header: one button that goes to the message, after which the
 * room shows the pin before it. Solid `surface`, not glass: it is the ground words are read on. The marks on
 * the left are the pins, the first one pinned at the top. One line on a short screen (F16).
 */
export function PinnedBar({
  index,
  count,
  text,
  by,
  busy,
  onGo,
  onGoneFocused,
}: {
  index: number;
  count: number;
  text: string;
  /** "Mint ปักไว้" */
  by: string;
  /** Looking for the message: it shows, and a press does nothing until that is over. */
  busy: boolean;
  onGo(viaKeyboard: boolean): void;
  /** It left the page (no pins any more) while it had focus. */
  onGoneFocused(): void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const gone = useRef(onGoneFocused);
  useLayoutEffect(() => {
    gone.current = onGoneFocused;
  });
  // The clean-up runs while the button is still on the page and holds the focus; the page is ready for it after.
  useLayoutEffect(() => {
    const el = button.current;
    return () => {
      if (el && document.activeElement === el) queueMicrotask(() => gone.current());
    };
  }, []);
  const short = useShortScreen();
  const place = count > 1 ? `${index + 1} จาก ${count}` : '';

  return (
    <button
      ref={button}
      type="button"
      data-pinned-bar
      aria-busy={busy || undefined}
      aria-label={['ข้อความที่ปักหมุด', place, text, by, 'ไปที่ข้อความ'].filter(Boolean).join(' ')}
      onClick={(e: MouseEvent<HTMLElement>) => onGo(e.currentTarget.matches(':focus-visible'))}
      className={`flex w-full cursor-pointer items-center gap-[12px] rounded-[16px] bg-surface px-[14px] text-left hover:bg-chip active:bg-chip ${short ? 'min-h-[44px] py-[6px]' : 'min-h-[56px] py-[8px]'} ${FOCUS_RING}`}
    >
      {count > 1 ? (
        <span aria-hidden className="flex w-[3px] shrink-0 flex-col gap-[3px] self-stretch">
          {Array.from({ length: count }, (_, i) => (
            <span key={i} data-mark={i === index ? 'shown' : ''} className={`w-full flex-1 rounded-full ${i === index ? 'bg-ink' : 'bg-field-stroke'}`} />
          ))}
        </span>
      ) : (
        <Pin aria-hidden className="size-[18px] shrink-0 text-sub" />
      )}
      <span className="min-w-0 flex-1">
        {!short && <span className="block truncate text-caption text-sub">{place ? `${by} · ${place}` : by}</span>}
        <span className="block truncate text-secondary text-ink">{text}</span>
      </span>
      {short && place && !busy && <span className="shrink-0 text-caption text-sub">{`${index + 1}/${count}`}</span>}
      {busy && <LoaderCircle aria-hidden data-busy className="size-[18px] shrink-0 text-sub motion-safe:animate-spin" />}
    </button>
  );
}
