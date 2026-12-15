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
export function menuTriggerProps(kind: Exclude<ButtonKind, 'ghost'>, size: ButtonSize) {
  return { 'data-glass-fill': '', className: `${TRIGGER_ICON_ONLY[size]} ${TRIGGER_TINT[kind]} border-0! ${GLASS_FOCUS_RING}` };
}

/** Ghost is a plain button (not glass), so it may set its own height: the kit's measures, token type. */
const GHOST: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 px-4 text-caption [&_svg]:size-3.5',
  md: 'h-10 gap-2 px-5 text-secondary [&_svg]:size-4',
  lg: 'h-12 gap-2 px-6 text-secondary [&_svg]:size-[18px]',
};
const GHOST_ICON_ONLY: Record<ButtonSize, string> = { sm: 'w-8 px-0', md: 'w-10 px-0', lg: 'w-12 px-0' };

export function Button({ kind = 'primary', size = 'lg', icon: Icon, iconOnly = false, label, full = false, className = '', type = 'button', ...rest }: ButtonProps) {
  const icon = Icon ? <Icon aria-hidden /> : undefined;
  const width = full ? 'w-full' : '';

  if (kind === 'ghost') {
    return (
      <button
        type={type}
        aria-label={iconOnly ? label : undefined}
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full font-bold whitespace-nowrap text-ink select-none hover:bg-chip active:bg-chip disabled:cursor-not-allowed disabled:bg-transparent disabled:text-placeholder [&_svg]:shrink-0 ${GHOST[size]} ${iconOnly ? GHOST_ICON_ONLY[size] : ''} ${width} ${FOCUS_RING} ${className}`}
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
      className={`${TINT[kind]} ${iconOnly ? ICON_ONLY[size] : ''} ${width} ${GLASS_FOCUS_RING} ${className}`}
      {...rest}
    >
      {iconOnly ? undefined : label}
    </GlassButton>
  );
}
