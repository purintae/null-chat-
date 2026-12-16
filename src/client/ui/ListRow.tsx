import type { ReactNode } from 'react';

/** A row's box: at least 52 px tall (spec 13 asks 48+). Shared with SwitchRow. Measures in px (the 4/8 grid), not rem. */
export const ROW_BOX = 'flex min-h-[52px] w-full items-center gap-[12px] px-[16px] py-[12px] text-left';
/** A pressable row. The outline is drawn inside the row: a group with rounded corners clips what is outside. */
export const ROW_PRESSABLE = 'cursor-pointer hover:bg-chip/60 active:bg-chip focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink';
/** A pressable row whose page is the one open beside the list (desktop spec 5.3): `chip`, with no hover change. */
export const ROW_CURRENT = 'cursor-pointer bg-chip focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink';
/** The leading slot: an avatar, or a 20 px icon. */
export const ROW_LEADING = 'flex shrink-0 items-center [&>svg]:size-[20px]';

/**
 * One row of a list (not glass, spec 11.1): leading (avatar or 20 px icon), title, subtitle, trailing.
 * At least 52 px tall (spec 13 asks 48+). A row with a subtitle is a person or a chat, so its title is
 * bold (spec 10.2: names in lists are bold); a settings row without one stays regular.
 * With `onClick` the whole row is one button; then `trailing` must not hold another control.
 * `danger` paints the title and the leading icon `danger` (block, sign out).
 * Rows are transparent: the group around them (`bg-surface rounded-2xl`, `line` separators) is the screen's.
 * `label` (a row with `onClick` only) is what a screen reader says for the whole row instead of its
 * contents in DOM order, e.g. the name before the avatar's "ออนไลน์".
 * `current` (a row with `onClick` only) marks the row whose page is open beside the list on the
 * desktop layouts: `aria-current="page"` and a `chip` background.
 */
export function ListRow({
  leading,
  title,
  subtitle,
  trailing,
  onClick,
  danger = false,
  label,
  current = false,
}: {
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
  onClick?(): void;
  danger?: boolean;
  label?: string;
  current?: boolean;
}) {
  const hasSubtitle = subtitle !== undefined && subtitle !== null && subtitle !== '';
  const body = (
    <>
      {leading !== undefined && <span className={ROW_LEADING}>{leading}</span>}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={`text-body ${hasSubtitle ? 'font-bold' : ''}`}>{title}</span>
        {hasSubtitle && <span className="line-clamp-2 text-secondary leading-[1.35] text-sub">{subtitle}</span>}
      </span>
      {trailing !== undefined && <span className="flex shrink-0 items-center gap-[4px] text-secondary text-sub [&>svg]:size-[18px]">{trailing}</span>}
    </>
  );
  const look = `${ROW_BOX} ${danger ? 'text-danger' : 'text-ink'}`;
  if (!onClick) return <div className={look}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-current={current ? 'page' : undefined}
      className={`${look} ${current ? ROW_CURRENT : ROW_PRESSABLE}`}
    >
      {body}
    </button>
  );
}
