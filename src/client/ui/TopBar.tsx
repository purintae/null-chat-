import { BellOff, ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { ScopedGlassButton } from './ScopedGlassButton';
import { useNav } from '../nav/NavProvider';
import { GLASS_FOCUS_RING, capClass } from './Button';
import { useLayout } from './layout';

/**
 * How the bars (TopBar's two, the TabBar's region, later the composer) sit over scrolling
 * content (spec 11.3, R6/R15).
 * - `floating` (glass passed on the iPhone): an iOS 26 progressive scroll edge, behind the bar,
 *   from the screen's edge (safe area included) to FADE px past the bar: blur that grows from the
 *   far end toward the bar, under a `bg` tint that does the same. No seam and no line.
 *   Glass buttons are clear and bend what scrolls under.
 * - `opaque` (glass failed): a solid `bg` panel with a `line` divider; glass buttons are tinted.
 */
export type Chrome = 'floating' | 'opaque';

/** The one-line switch between the two looks. */
export const CHROME: Chrome = 'floating';

/**
 * How far past the bar's edge the scroll edge fades out (px). 56 in the progressive-edge trial
 * (c9109e1); back to 28 on 2026-12-15 (Jean, on the iPhone: the wash under the room's header took
 * too much of the messages). The space under lists (Room's LIST_SPACE, Screen's OVER_TAB_BAR)
 * follows it.
 */
export const FADE = 28;
/** The blur radii (px) of the progressive blur's layers: weakest (far end) to strongest (next to the bar). */
export const BLUR_STEPS = [1, 2, 4, 8, 16] as const;
/** The tint's strength (%) next to and behind the bar. */
const TINT = 92;
const FAR = 100000;

type Stop = readonly [distanceFromFarEnd: number, alpha: number];

/** A linear gradient along the fade; `direction` points from the bar toward the far end. */
function along(direction: 'to bottom' | 'to top', stops: Stop[], colour: (alpha: number) => string) {
  const list = [...stops].sort((x, y) => y[0] - x[0]).map(([d, a]) => `${colour(a)} calc(100% - ${d}px)`);
  return `linear-gradient(${direction}, ${list.join(', ')})`;
}
/** Mask stops carry only alpha (the RGB is ignored). */
const maskColour = (a: number) => `rgb(0 0 0 / ${a})`;
const tintColour = (a: number) => `color-mix(in srgb, var(--color-bg) ${a * TINT}%, transparent)`;

/**
 * Layer k's band, measured from the far end in steps of s = FADE / layers: it ramps in over
 * [(k-1)s, ks], holds to (k+1)s and ramps out by (k+2)s, so neighbours overlap and the sum has no
 * visible steps. The weakest starts solid at the far end; the strongest holds on through the bar.
 */
function bandStops(k: number): Stop[] {
  const s = FADE / BLUR_STEPS.length;
  const last = k === BLUR_STEPS.length - 1;
  const rampIn: Stop[] = k === 0 ? [[0, 1]] : [[(k - 1) * s, 0], [k * s, 1]];
  const rampOut: Stop[] = last ? [[FAR, 1]] : [[(k + 1) * s, 1], [(k + 2) * s, 0]];
  return [...rampIn, ...rampOut];
}

const BLUR_MASKS = {
  top: BLUR_STEPS.map((_, k) => along('to bottom', bandStops(k), maskColour)),
  bottom: BLUR_STEPS.map((_, k) => along('to top', bandStops(k), maskColour)),
};
/** The tint eases in from the far end, then climbs fast so a dark bubble is mostly hidden before the bar. */
const TINT_STOPS: Stop[] = [[0, 0], [0.25 * FADE, 0.35], [0.5 * FADE, 0.75], [0.75 * FADE, 0.95], [FADE, 1], [FAR, 1]];
const TINT_FILL = { top: along('to bottom', TINT_STOPS, tintColour), bottom: along('to top', TINT_STOPS, tintColour) };

const BARS: Record<Chrome, { top: string; bottom: string }> = {
  floating: { top: '', bottom: '' },
  opaque: { top: 'bg-bg border-b border-line', bottom: 'bg-bg border-t border-line' },
};

/**
 * The bar's own surface: a class for its root, and the scroll-edge wash to put first inside it.
 * The bar's root must reach the screen's edge (its padding takes the safe area), so the wash does too.
 */
export function useBarChrome(edge: 'top' | 'bottom') {
  const chrome = CHROME;
  return { chrome, className: BARS[chrome][edge], backdrop: scrollEdge(edge, chrome) };
}

/**
 * The progressive scroll edge (floating only): one wrapper holding 5 masked blur layers (the
 * strongest, 16 px, also saturates and covers the bar's own area) and a `bg` tint. Layers are
 * stacked, so nothing else sits between them and the content, and the wrapper alone carries the
 * `data-scroll-edge` hook that hides the top edge at rest.
 */
export function scrollEdge(edge: 'top' | 'bottom', chrome: Chrome) {
  if (chrome !== 'floating') return null;
  return (
    <span
      aria-hidden
      data-scroll-edge={edge}
      className={`pointer-events-none absolute inset-x-0 ${edge === 'top' ? 'top-0' : 'bottom-0'}`}
      style={{ [edge === 'top' ? 'bottom' : 'top']: -FADE }}
    >
      {BLUR_STEPS.map((px, k) => {
        const mask = BLUR_MASKS[edge][k];
        const filter = `blur(${px}px)${k === BLUR_STEPS.length - 1 ? ' saturate(1.5)' : ''}`;
        return (
          <span
            key={px}
            data-blur={px}
            className="absolute inset-0"
            style={{ backdropFilter: filter, WebkitBackdropFilter: filter, maskImage: mask, WebkitMaskImage: mask }}
          />
        );
      })}
      <span data-tint className="absolute inset-0" style={{ backgroundImage: TINT_FILL[edge] }} />
    </span>
  );
}

/**
 * A 48 px icon-only glass button for a bar (back, +): clear over a scroll edge, tinted on an opaque bar.
 * On clear glass the icon keeps the kit's colour, which follows the glass's measured tone (near-black
 * on light glass, white on dark) so it reads over whatever scrolls under; on an opaque bar it is `ink`.
 * Its 3rem grows with the iOS text size only up to 56 px (F16's lg cap; ~100 px without it at a 34 px
 * root). At 17 px it is 51 px, under the cap, so nothing changes there.
 */
export function BarButton({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick?: (event: MouseEvent<HTMLElement>) => unknown }) {
  const chrome = CHROME;
  return (
    <ScopedGlassButton
      size="lg"
      material={chrome === 'floating' ? 'clear' : 'tinted'}
      aria-label={label}
      icon={<Icon aria-hidden />}
      onClick={onClick}
      className={`w-12 !px-0 ${chrome === 'floating' ? '' : 'bg-chip text-ink'} ${GLASS_FOCUS_RING} ${capClass('lg', true)}`}
    />
  );
}

/** A tab's root header: the large title (an h1, spec 13) with one 48 px action on the right. */
export function LargeTitleBar({ title, action, below }: { title: string; action?: ReactNode; below?: ReactNode }) {
  const bar = useBarChrome('top');
  return (
    <header className={`relative px-[16px] pt-[calc(env(safe-area-inset-top)_+_8px)] pb-[8px] ${bar.className}`}>
      {bar.backdrop}
      <div className="relative flex min-h-12 items-center gap-[8px]">
        <h1 className="min-w-0 flex-1 text-title-xl font-bold text-ink">{title}</h1>
        {action}
      </div>
      {below && <div className="relative mt-[8px]">{below}</div>}
    </header>
  );
}

/**
 * F15: a tappable title's button holds only the name, so the heading and the button's name stay the
 * title, but its ::after covers the nearest positioned box: the phone's whole middle cell, or the
 * desktop's picture + name + status block. That block (`data-title-block`) draws the pressed / hover
 * fill and the focus ring, so the button has no ring of its own.
 */
const TITLE_BUTTON = 'cursor-pointer after:absolute after:inset-0 focus-visible:outline-none';
/**
 * FOCUS_RING (ui/Button) on the block while its button has keyboard focus; a test keeps the two equal.
 * `button:` and not any descendant: pages focus their h1 from script as a ring-less landing spot
 * (PageFrame, the password nudge), and that h1 sits in this block.
 */
const BLOCK_RING = 'has-[button:focus-visible]:outline-2 has-[button:focus-visible]:outline-offset-2 has-[button:focus-visible]:outline-ink';

/**
 * A stacked page's header: back (GlassButton lg), the title in the middle and a line under it.
 * With `onTitleTap` the title is a button with a chevron on the phone (the room's name opens the
 * friend); on the desktop it has none (it toggles the room's panel).
 * The subtitle is a polite live region, so "กำลังพิมพ์…" is announced as it comes and goes.
 * `below` (the room's connection notice, the password nudge) sits under it, on the same scroll edge.
 * `replace` (the room's search) takes the place of that whole row, on the phone and the desktop, and leaves
 * `below` where it is.
 *
 * Not on the phone (desktop spec 5.3): a solid 64 px bar with a `line` under it, `leading` (the room's
 * picture) and the title on the left and `trailing` on the right. The back button is only for a page
 * stacked over another (depth 2+); a bar with nothing to show (the first page, no title, no leading
 * or trailing) is not drawn, so the page starts at the top. Before sign-in (the navigator's phone rules,
 * desktop spec 8) and without a navigator it is the phone's bar at any width.
 */
export function NavBar({
  onBack,
  title,
  subtitle,
  onTitleTap,
  muted = false,
  below,
  leading,
  trailing,
  action,
  replace,
}: {
  onBack(): void;
  title?: ReactNode;
  subtitle?: ReactNode;
  onTitleTap?(): void;
  muted?: boolean;
  below?: ReactNode;
  /** Wide only: before the title (the room's picture). */
  leading?: ReactNode;
  /** Wide only: pinned to the right. */
  trailing?: ReactNode;
  /** Phone only: one 48 px button in the column on the right. */
  action?: ReactNode;
  /** In place of the back button, the title and everything beside it. */
  replace?: ReactNode;
}) {
  const bar = useBarChrome('top');
  const layout = useLayout();
  // The desktop bar only where the navigator follows the desktop rules: in the signed-in shell of a
  // wide window. The screens before sign-in (and a bar with no navigator) keep the phone's bar.
  let depth = Infinity;
  let desktopNav = false;
  try {
    ({ depth, wide: desktopNav } = useNav());
  } catch {
    // no <NavProvider>
  }
  const wide = desktopNav && layout !== 'narrow';
  const hasTitle = title !== undefined && title !== null;
  const mutedMark = muted && (
    <>
      {/* 14 px exactly (the root font is 17 px, so size-3.5 would be ~15) */}
      <BellOff aria-hidden className="size-[14px] shrink-0 text-sub" />
      <span className="sr-only">ปิดแจ้งเตือนอยู่</span>
    </>
  );
  if (wide) {
    const showBack = depth > 1;
    const empty = !showBack && !hasTitle && !leading && !trailing;
    const tappable = hasTitle && onTitleTap;
    const titleColumn = (
      <div className={`flex min-w-0 flex-col justify-center ${tappable ? '' : 'flex-1'}`}>
        {hasTitle && (
          <h1 className="flex max-w-full min-w-0 items-center gap-[4px] text-body font-semibold text-ink">
            {/* No chevron here: the title toggles the room's panel, it opens no page (BR-1, Figma). */}
            {onTitleTap ? (
              <button type="button" onClick={onTitleTap} className={`flex min-w-0 items-center ${TITLE_BUTTON}`}>
                <span className="truncate">{title}</span>
              </button>
            ) : (
              <span className="truncate">{title}</span>
            )}
            {mutedMark}
          </h1>
        )}
        <p aria-live="polite" className="max-w-full truncate text-[14px] leading-[18px] text-sub">
          {subtitle}
        </p>
      </div>
    );
    return (
      <>
        {/* As tall as the bar it stands in for, unless it needs a second row. */}
        {replace && <header className="relative flex min-h-[64px] items-center border-b border-line bg-bg px-[20px] py-[8px]">{replace}</header>}
        {!replace && !empty && (
          <header className="relative flex h-[64px] items-center gap-[12px] border-b border-line bg-bg px-[20px]">
            {showBack && <BarButton icon={ChevronLeft} label="กลับ" onClick={onBack} />}
            {tappable ? (
              // F15: the picture, the name and the status are one target; the button's ::after covers the block.
              <div className="flex min-w-0 flex-1 items-center">
                <div
                  data-title-block
                  className={`relative -mx-[8px] flex min-h-[48px] min-w-0 items-center gap-[12px] rounded-[12px] px-[8px] [@media(hover:hover)]:has-[button:hover]:bg-chip has-[button:active]:bg-chip ${BLOCK_RING}`}
                >
                  {leading}
                  {titleColumn}
                </div>
              </div>
            ) : (
              <>
                {leading}
                {titleColumn}
              </>
            )}
            {trailing}
          </header>
        )}
        {below && <div className="bg-bg px-[20px] py-[8px]">{below}</div>}
      </>
    );
  }
  return (
    <header className={`relative px-[16px] pt-[calc(env(safe-area-inset-top)_+_8px)] pb-[8px] ${bar.className}`}>
      {bar.backdrop}
      {/* The third column, empty or not, keeps the title centred on the screen, as iOS centres it. The side
          columns and the row follow the capped back button (BarButton), so at a big text size the
          title's cell, F15's tap target, keeps the width the button gave back. */}
      {replace ? (
        <div className="relative flex min-h-[min(3rem,56px)] items-center">{replace}</div>
      ) : (
        <div className="relative grid min-h-[min(3rem,56px)] grid-cols-[min(3rem,56px)_minmax(0,1fr)_min(3rem,56px)] items-center gap-[8px]">
          <BarButton icon={ChevronLeft} label="กลับ" onClick={onBack} />
          {/* `relative` and stretched to the row: the title button's ::after covers this whole cell (F15). */}
          <div className="relative flex min-w-0 flex-col items-center justify-center self-stretch text-center">
            {hasTitle && onTitleTap ? (
              <div
                data-title-block
                className={`flex min-h-[44px] max-w-full min-w-0 flex-col items-center justify-center rounded-[12px] px-[12px] has-[button:active]:bg-chip ${BLOCK_RING}`}
              >
                <h1 className="flex max-w-full min-w-0 items-center gap-[4px] text-body font-bold text-ink">
                  <button type="button" onClick={onTitleTap} className={`flex min-w-0 items-center gap-[2px] ${TITLE_BUTTON}`}>
                    <span className="truncate">{title}</span>
                    <ChevronRight aria-hidden className="size-4 shrink-0 text-sub" />
                  </button>
                  {mutedMark}
                </h1>
                <p aria-live="polite" className="max-w-full truncate text-caption text-sub">
                  {subtitle}
                </p>
              </div>
            ) : (
              <>
                {hasTitle && (
                  <h1 className="flex max-w-full min-w-0 items-center gap-[4px] text-body font-bold text-ink">
                    <span className="truncate">{title}</span>
                    {mutedMark}
                  </h1>
                )}
                <p aria-live="polite" className="max-w-full truncate text-caption text-sub">
                  {subtitle}
                </p>
              </>
            )}
          </div>
          {action}
        </div>
      )}
      {below && <div className="relative mt-[8px]">{below}</div>}
    </header>
  );
}
