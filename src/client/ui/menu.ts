/**
 * The app's menus (spec 11.2 step 2, R20): UI SDK's menu content drawn as the kit's surface card
 * (a GlassCard with SURFACE_CARD), as GlassMenu's submenu card is. The message menu, the attach menu
 * and the activity row's "…" share these classes (px spacing only); each menu adds its own min width.
 */

/** One row (the kit's menu row: 44 px, a 16 px corner), the label leading and its icon trailing as in D8; `danger` when destructive. */
export const MENU_ROW =
  'relative flex min-h-[44px] cursor-pointer items-center justify-between gap-[24px] rounded-[16px] px-[14px] py-[8px] text-body whitespace-nowrap outline-none select-none data-[highlighted]:bg-ink/10 data-[destructive]:text-danger focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink [&_svg]:size-[20px] [&_svg]:shrink-0';

/** The glass card a menu opens in, with GlassMenu's motion: it fades in where it lies; no scale with reduced motion (spec 13). */
export const MENU_SURFACE =
  'overflow-visible! rounded-[24px] p-[6px] text-ink! outline-none origin-(--transform-origin) transition-[opacity,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-100 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 motion-reduce:scale-100!';

/** The hairline between a menu's groups. */
export const MENU_SEPARATOR = 'mx-[14px] my-[4px] h-px shrink-0 bg-ink/15';
