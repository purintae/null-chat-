import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { countLabel } from '@/client/lib/format';
import { useNav } from '@/client/nav/NavProvider';
import type { Tab } from '@/client/nav/routes';
import { Avatar } from './Avatar';
import { FOCUS_RING } from './Button';
import { TAB_ICON, tabKeyTarget, TABS } from './TabBar';

/** The rail's buttons: 48 px; a tab is a rounded square (the selected one on `chip`), my avatar a circle. */
const BUTTON = `group relative flex size-[48px] cursor-pointer items-center justify-center ${FOCUS_RING}`;

/**
 * My avatar opens "เพิ่มเติม › โปรไฟล์" (spec 5.2, R12): the more tab with my profile beside its menu,
 * from any tab. As a start over (the URL's own state, history seeded '/', '/more', '/more/profile'),
 * so one back gives the more menu and its empty pane.
 */
const MY_PROFILE = { name: 'more', page: 'profile' } as const;

/** Up/Down move along the rail as Left/Right do along the tab bar. */
const ALONG: Record<string, string> = { ArrowDown: 'ArrowRight', ArrowUp: 'ArrowLeft' };

/**
 * The desktop's navigation rail (desktop spec 5.2), in place of the tab bar: the four tabs in the
 * tab bar's order, icons and labels, then my avatar at the bottom, which opens my profile. Solid
 * `surface` against the window's edge, not glass (spec UI 11.1: glass is for what floats over
 * content). The selected tab sits on `chip` and its icon is heavier (TAB_ICON); counts follow the
 * tab bar's rule (`primary`, 99+). Hovering or focusing a button shows its name beside it.
 * One tab stop: the arrow keys (and Home/End) move the focus along the rail; Enter or Space opens
 * the tab, so moving through the rail never closes the open page.
 */
export function Rail({
  tab,
  onChange,
  badges,
  me,
}: {
  tab: Tab;
  onChange(t: Tab): void;
  badges: Partial<Record<Tab, number>>;
  me: { name: string; avatarId: string | null };
}) {
  const nav = useNav();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = tabKeyTarget(ALONG[event.key] ?? event.key, index, TABS.length);
    if (target === null) return;
    event.preventDefault();
    refs.current[target]?.focus();
  };

  return (
    <nav aria-label="แท็บหลัก" className="relative z-20 flex h-full w-[72px] shrink-0 flex-col items-center border-r border-line bg-surface py-[12px]">
      <ul className="flex flex-col items-center gap-[8px]">
        {TABS.map(({ tab: t, label, Icon }, i) => {
          const selected = t === tab;
          const icon = selected ? TAB_ICON.selected : TAB_ICON.idle;
          const count = badges[t] ?? 0;
          return (
            <li key={t}>
              <button
                ref={(el) => {
                  refs.current[i] = el;
                }}
                type="button"
                aria-label={count > 0 ? `${label}, ใหม่ ${countLabel(count)}` : label}
                aria-current={selected ? 'true' : undefined}
                tabIndex={selected ? 0 : -1}
                onClick={() => onChange(t)}
                onKeyDown={(event) => onKeyDown(event, i)}
                className={`${BUTTON} rounded-[18px] ${selected ? 'bg-chip' : 'hover:bg-chip/60 active:bg-chip'}`}
              >
                <span className="relative flex">
                  <Icon aria-hidden strokeWidth={icon.strokeWidth} className={`size-[24px] ${icon.className}`} />
                  {count > 0 && (
                    <span aria-hidden className="absolute -top-[6px] left-[calc(100%_-_8px)] min-w-[18px] rounded-full bg-primary px-[4px] py-px text-center text-meta font-bold text-on-primary">
                      {countLabel(count)}
                    </span>
                  )}
                </span>
                <Tooltip>{label}</Tooltip>
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" aria-label="โปรไฟล์ของฉัน" onClick={() => nav.reset(MY_PROFILE)} className={`${BUTTON} mt-auto rounded-full`}>
        <Avatar name={me.name} avatarId={me.avatarId} size={40} />
        <Tooltip>โปรไฟล์ของฉัน</Tooltip>
      </button>
    </nav>
  );
}

/**
 * A button's name to its right while it is hovered or has keyboard focus: a small solid `ink` pill
 * with `bg` text (as Jean approved in Figma; not glass). Hidden from screen readers: the button's
 * own label says it.
 */
function Tooltip({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute top-1/2 left-[calc(100%_+_8px)] -translate-y-1/2 rounded-full bg-ink px-[10px] py-[4px] text-[14px] leading-[1.3] whitespace-nowrap text-bg opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
    >
      {children}
    </span>
  );
}
