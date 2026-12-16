import { Bell, Ellipsis, MessageCircle, Users, type LucideIcon } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';
import { GlassLens } from '@/components/liquid-glass/glass-lens';
import { countLabel } from '@/client/lib/format';
import type { Tab } from '@/client/nav/routes';
import { FOCUS_RING } from './Button';
import { useBarChrome } from './TopBar';

/** Order from Jean's wireframe (spec 5.1); the desktop rail (Rail.tsx) shows the same tabs. */
export const TABS: readonly { tab: Tab; label: string; Icon: LucideIcon }[] = [
  { tab: 'friends', label: 'เพื่อน', Icon: Users },
  { tab: 'chats', label: 'แชท', Icon: MessageCircle },
  { tab: 'activity', label: 'การแจ้งเตือน', Icon: Bell },
  { tab: 'more', label: 'เพิ่มเติม', Icon: Ellipsis },
];

/** Each tab's name, which is also its root's large title. */
export const TAB_LABEL = Object.fromEntries(TABS.map((t) => [t.tab, t.label])) as Record<Tab, string>;

/**
 * The selected tab is told apart by more than the lens's colour (spec 13, WCAG 1.4.11): its icon is
 * heavier and `ink`, the others `sub` at lucide's usual weight (each at least 3:1 on the lens, the bar
 * and the page in both themes: contrast.test.ts). One place to tune it; giving both the same values
 * goes back to the lens alone.
 */
export const TAB_ICON = {
  selected: { strokeWidth: 2.25, className: 'text-ink' },
  idle: { strokeWidth: 2, className: 'text-sub' },
} as const;

/** Where a key moves the selection in a row of `count` tabs (wrapping), or null for any other key. */
export function tabKeyTarget(key: string, index: number, count: number): number | null {
  if (key === 'ArrowRight') return (index + 1) % count;
  if (key === 'ArrowLeft') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/**
 * The capsule: plain frosted glass of our own (`backdrop-filter`), not the kit's; the kit's glass is
 * only the lens on the selected tab (spec 11.1). On an opaque bar the capsule loses its frost.
 */
const CAPSULE = {
  floating: 'border border-line bg-field/75 shadow-lg shadow-ink/8 backdrop-blur-xl backdrop-saturate-150 dark:shadow-none',
  opaque: '',
};

/**
 * The tab bar: a role="tablist" with one tab stop; Left/Right (and Home/End) move focus and
 * select. Counts are primary with on-primary numbers, never red and never GlassBadge.
 */
export function TabBar({ tab, onChange, badges }: { tab: Tab; onChange(t: Tab): void; badges: Partial<Record<Tab, number>> }) {
  const bar = useBarChrome('bottom');
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = tabKeyTarget(event.key, index, TABS.length);
    if (target === null) return;
    event.preventDefault();
    refs.current[target]?.focus();
    onChange(TABS[target].tab);
  };

  return (
    // Its height stays rem on purpose (top padding, capsule padding, 2.5rem tabs): it grows with the
    // iOS text size, and Screen.tsx's room under the content grows with it. The rest is px.
    <div className={`relative px-[20px] pt-2 pb-[calc(env(safe-area-inset-bottom)_+_8px)] ${bar.className}`}>
      {bar.backdrop}
      {/* GlassLens contract: it comes first in a data-glass-host container whose options are
          role="tab"; the selected one holds the flat highlight (data-glass-highlight), whose
          background is the lens colour. */}
      <div role="tablist" aria-label="แท็บหลัก" data-glass-host="" className={`relative isolate flex items-center gap-[4px] rounded-full p-1 ${CAPSULE[bar.chrome]}`}>
        <GlassLens value={tab} orientation="horizontal" />
        {TABS.map(({ tab: t, label, Icon }, i) => {
          const selected = t === tab;
          const icon = selected ? TAB_ICON.selected : TAB_ICON.idle;
          const count = badges[t] ?? 0;
          return (
            <button
              key={t}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-label={count > 0 ? `${label}, ใหม่ ${countLabel(count)}` : label}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(t)}
              onKeyDown={(event) => onKeyDown(event, i)}
              className={`relative flex h-10 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-full text-ink ${FOCUS_RING}`}
            >
              {selected && <span aria-hidden data-glass-highlight="" className="absolute inset-0 rounded-full bg-chip [[data-glass-moving]_&]:opacity-0" />}
              <span className="relative z-20 flex">
                <Icon aria-hidden strokeWidth={icon.strokeWidth} className={`size-[22px] ${icon.className}`} />
                {count > 0 && (
                  <span aria-hidden className="absolute -top-[6px] left-[calc(100%_-_8px)] min-w-[18px] rounded-full bg-primary px-[4px] py-px text-center text-meta font-bold text-on-primary">
                    {countLabel(count)}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
