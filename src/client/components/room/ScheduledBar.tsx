import { ChevronRight, Clock, TriangleAlert } from 'lucide-react';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { ScheduledMessage } from '@/shared/protocol';
import { barText } from '../../lib/schedule';
import { FOCUS_RING } from '../../ui/Button';
import { Phrases } from '../../ui/Phrases';
import { useShortScreen } from '../../ui/useShortScreen';
import { useServerNow } from '../../useServerNow';

interface Props {
  /** Not empty. */
  items: readonly ScheduledMessage[];
  onOpen(): void;
  /** It left the page (nothing waits any more) while it had the focus. */
  onGoneFocused(): void;
}

function subscribeFocus(onChange: () => void): () => void {
  document.addEventListener('focusin', onChange);
  document.addEventListener('focusout', onChange);
  return () => {
    document.removeEventListener('focusin', onChange);
    document.removeEventListener('focusout', onChange);
  };
}

/**
 * My messages that wait for their time, over the composer (send options spec 4): one line (two when large text needs
 * them, as the time must not be cut off) and one button, which opens their list. Solid `surface`, as the pins' bar
 * is. On a short screen it makes way for the messages while the field has the focus.
 */
export function ScheduledBar(props: Props) {
  const short = useShortScreen();
  const typing = useSyncExternalStore(subscribeFocus, () => document.activeElement?.id === 'composer');
  return short && typing ? null : <Bar {...props} />;
}

function Bar({ items, onOpen, onGoneFocused }: Props) {
  const { text, failed } = barText(items, useServerNow(60_000));
  const Icon = failed ? TriangleAlert : Clock;

  const button = useRef<HTMLButtonElement>(null);
  const gone = useRef(onGoneFocused);
  useLayoutEffect(() => {
    gone.current = onGoneFocused;
  });
  // The clean-up runs while the bar is still on the page and holds the focus; the page is ready for it after.
  useLayoutEffect(() => {
    const el = button.current;
    return () => {
      if (el && document.activeElement === el) queueMicrotask(() => gone.current());
    };
  }, []);

  return (
    <button
      ref={button}
      type="button"
      data-scheduled-bar
      aria-haspopup="dialog"
      onClick={onOpen}
      className={`flex min-h-[44px] w-full cursor-pointer items-center gap-[12px] rounded-[16px] bg-surface px-[14px] py-[6px] text-left select-none hover:bg-chip active:bg-chip ${failed ? 'text-danger' : 'text-ink'} ${FOCUS_RING}`}
    >
      <Icon aria-hidden className={`size-[18px] shrink-0 ${failed ? '' : 'text-sub'}`} />
      <span className="min-w-0 flex-1 text-secondary">
        <Phrases text={text} />
      </span>
      <ChevronRight aria-hidden className={`size-[18px] shrink-0 ${failed ? '' : 'text-sub'}`} />
    </button>
  );
}
