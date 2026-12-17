import type { LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes, MouseEvent } from 'react';
import { GlassButton } from '@/components/liquid-glass/glass-button';

/** The focus ring everywhere (spec 13): ink, 2 px, 2 px out. */
export const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';

/**
 * The same ring on a kit control. The kit sets `outline-none` (style none, so the outline needs
 * `outline-solid` back) and a blue box-shadow ring, which its own stylesheet hides once the glass
 * draws; the box-shadow goes so only the token ring shows, glass or not.
 */
export const GLASS_FOCUS_RING = `${FOCUS_RING} focus-visible:outline-solid focus-visible:[box-shadow:none]!`;

export type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export type ButtonProps = {
  kind?: ButtonKind;
  /** sm 32 · md 40 · lg 48. One size per row (spec 11.2). */
  size?: ButtonSize;
  icon?: LucideIcon;
  /** Shows only the icon; `label` becomes the aria-label. */
  iconOnly?: boolean;
  label: string;
  full?: boolean;
  /**
   * Grows with the iOS text size only up to a cap (CAP: sm 40 · md 48 · lg 56 px) instead of without
   * limit (F16: at twice the text size the composer's 3rem buttons stood 102 px). Opt-in; nothing
   * changes at the default 17 px root, where the rem sizes sit under the caps.
   */
  capped?: boolean;
  /** A Promise keeps a glass button pending (no second press, announced) until it settles. */
  onClick?: (event: MouseEvent<HTMLElement>) => unknown;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'onClick'>;

/** Tinted glass takes its colour from the button's own background class (kit: glass-button.tsx). */
const TINT: Record<Exclude<ButtonKind, 'ghost'>, string> = {
  primary: 'bg-primary text-on-primary',
  secondary: 'bg-chip text-ink',
  danger: 'bg-danger text-on-primary',
};

/** Icon-only glass buttons are circles: the kit's width for each size, no side padding. */
const ICON_ONLY: Record<ButtonSize, string> = { sm: 'w-8 !px-0', md: 'w-10 !px-0', lg: 'w-12 !px-0' };

/**
 * The caps for `capped` (F16): the kit's rem size, but no bigger than these px. Height always; on a
 * circle the width too, and no side padding, since the ghost's rem `px-*` would otherwise keep it
 * wider than the cap (68 px at a 34 px root). `!` and placed last because the kit's own `h-*` / `w-*`
 * sit in the same list. Also on the bars' own glass buttons (ui/TopBar BarButton).
 */
const CAP_H: Record<ButtonSize, string> = { sm: 'h-[min(2rem,40px)]!', md: 'h-[min(2.5rem,48px)]!', lg: 'h-[min(3rem,56px)]!' };
const CAP_W: Record<ButtonSize, string> = { sm: 'w-[min(2rem,40px)]!', md: 'w-[min(2.5rem,48px)]!', lg: 'w-[min(3rem,56px)]!' };
export const capClass = (size: ButtonSize, circle: boolean): string => (circle ? `${CAP_H[size]} ${CAP_W[size]} px-0!` : CAP_H[size]);

/**
 * A GlassDropdownMenuTrigger drawn as one of our icon-only tinted buttons. The trigger is a glass
 * button of the kit's own (40 px, white), so its `className` takes GlassButton's measures for the
 * size (height, width, icon) and our tint; `!` because the trigger's own classes sit in the same
 * list. `data-glass-fill` is the kit's own switch (glass-popup.tsx, set by a tinted
 * GlassButtonGroup): with it the glass takes the button's CSS background whole instead of white
 * (light) or black (dark), so the trigger matches a tinted GlassButton beside it, and the list
 * that grows out of it takes the same colour.
 */
const TRIGGER_ICON_ONLY: Record<ButtonSize, string> = {
  sm: 'h-8! w-8! px-0! [&_svg]:size-3.5!',
  md: 'h-10! w-10! px-0! [&_svg]:size-4!',
  lg: 'h-12! w-12! px-0! [&_svg]:size-[18px]!',
};
const TRIGGER_TINT: Record<Exclude<ButtonKind, 'ghost'>, string> = {
  primary: 'bg-primary! text-on-primary!',
  secondary: 'bg-chip! text-ink!',
  danger: 'bg-danger! text-on-primary!',
};
export function menuTriggerProps(kind: Exclude<ButtonKind, 'ghost'>, size: ButtonSize, opts: { capped?: boolean } = {}) {
  const capped = opts.capped ? ` ${capClass(size, true)}` : '';
  return { 'data-glass-fill': '', className: `${TRIGGER_ICON_ONLY[size]} ${TRIGGER_TINT[kind]} border-0! ${GLASS_FOCUS_RING}${capped}` };
}

/** Ghost is a plain button (not glass), so it may set its own height: the kit's measures, token type. */
const GHOST: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 px-4 text-caption [&_svg]:size-3.5',
  md: 'h-10 gap-2 px-5 text-secondary [&_svg]:size-4',
  lg: 'h-12 gap-2 px-6 text-secondary [&_svg]:size-[18px]',
};
const GHOST_ICON_ONLY: Record<ButtonSize, string> = { sm: 'w-8 px-0', md: 'w-10 px-0', lg: 'w-12 px-0' };

export function Button({ kind = 'primary', size = 'lg', icon: Icon, iconOnly = false, label, full = false, capped = false, className = '', type = 'button', ...rest }: ButtonProps) {
  const icon = Icon ? <Icon aria-hidden /> : undefined;
  const width = full ? 'w-full' : '';
  const sizeCap = capped ? ` ${capClass(size, iconOnly)}` : '';

  if (kind === 'ghost') {
    return (
      <button
        type={type}
        aria-label={iconOnly ? label : undefined}
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full font-bold whitespace-nowrap text-ink select-none hover:bg-chip active:bg-chip disabled:cursor-not-allowed disabled:bg-transparent disabled:text-placeholder [&_svg]:shrink-0 ${GHOST[size]} ${iconOnly ? GHOST_ICON_ONLY[size] : ''} ${width} ${FOCUS_RING} ${className}${sizeCap}`}
        {...rest}
      >
        {icon}
        {!iconOnly && label}
      </button>
    );
  }

  return (
    <GlassButton
      material="tinted"
      size={size}
      type={type}
      icon={icon}
      iconPosition="start"
      aria-label={iconOnly ? label : undefined}
      className={`${TINT[kind]} ${iconOnly ? ICON_ONLY[size] : ''} ${width} ${GLASS_FOCUS_RING} ${className}${sizeCap}`}
      {...rest}
    >
      {iconOnly ? undefined : label}
    </GlassButton>
  );
}
