import { BellOff, ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { FOCUS_RING, GLASS_FOCUS_RING } from './Button';

/**
 * How the bars (TopBar's two, the TabBar's region, later the composer) sit over scrolling
 * content (spec 11.3, R6/R15).
 * - `floating` (glass passed on the iPhone): an iOS 26 scroll edge. ONE layer behind the bar,
 *   from the screen's edge (safe area included) to FADE px past the bar: a blurred `bg` wash,
 *   solid behind the bar's content, then faded out by an eased mask. The mask fades the blur with
 *   the wash, and nothing else is stacked there, so there is no seam and no line.
 *   Glass buttons are clear and bend what scrolls under.
 * - `opaque` (glass failed): a solid `bg` panel with a `line` divider; glass buttons are tinted.
 */
export type Chrome = 'floating' | 'opaque';

/** The one-line switch between the two looks. */
export const CHROME: Chrome = 'floating';

/** How far past the bar's edge the scroll edge fades out (px). */
const FADE = 28;
/**
 * The fade's curve, smoothstep (eased at both ends): an eased start leaves no band where the solid
 * part ends, an eased end none where it meets the page. [position 0–1 through the fade, opacity].
 */
const EASE = [
  [0, 1],
  [0.2, 0.9],
  [0.4, 0.65],
  [0.6, 0.35],
  [0.8, 0.1],
  [1, 0],
] as const;

/** Solid up to FADE px before the far end, then eased out. Mask stops carry only alpha (the RGB is ignored). */
function edgeMask(direction: 'to bottom' | 'to top') {
  const stops = EASE.map(([t, a]) => `rgb(0 0 0 / ${a}) calc(100% - ${FADE - t * FADE}px)`).join(', ');
  return `linear-gradient(${direction}, ${stops})`;
}
const MASK = { top: edgeMask('to bottom'), bottom: edgeMask('to top') };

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
  const backdrop =
    chrome === 'floating' ? (
      <span
        aria-hidden
        data-scroll-edge={edge}
        className={`pointer-events-none absolute inset-x-0 bg-bg/80 backdrop-blur-xl backdrop-saturate-150 ${edge === 'top' ? 'top-0' : 'bottom-0'}`}
        style={{ [edge === 'top' ? 'bottom' : 'top']: -FADE, maskImage: MASK[edge], WebkitMaskImage: MASK[edge] }}
      />
    ) : null;
  return { chrome, className: BARS[chrome][edge], backdrop };
}

/**
 * A 48 px icon-only glass button for a bar (back, +): clear over a scroll edge, tinted on an opaque bar.
 * On clear glass the icon keeps the kit's colour, which follows the glass's measured tone (near-black
 * on light glass, white on dark) so it reads over whatever scrolls under; on an opaque bar it is `ink`.
 */
export function BarButton({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick?: (event: MouseEvent<HTMLElement>) => unknown }) {
  const chrome = CHROME;
  return (
    <GlassButton
      size="lg"
      material={chrome === 'floating' ? 'clear' : 'tinted'}
      aria-label={label}
      icon={<Icon aria-hidden />}
      onClick={onClick}
      className={`w-12 !px-0 ${chrome === 'floating' ? '' : 'bg-chip text-ink'} ${GLASS_FOCUS_RING}`}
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
 * A stacked page's header: back (GlassButton lg), the title in the middle and a line under it.
 * With `onTitleTap` the title is a button with a chevron (the room's name opens the friend).
 * The subtitle is a polite live region, so "กำลังพิมพ์…" is announced as it comes and goes.
 * `below` (the room's connection notice, the password nudge) sits under it, on the same scroll edge.
 */
export function NavBar({
  onBack,
  title,
  subtitle,
  onTitleTap,
  muted = false,
  below,
}: {
  onBack(): void;
  title?: ReactNode;
  subtitle?: ReactNode;
  onTitleTap?(): void;
  muted?: boolean;
  below?: ReactNode;
}) {
  const bar = useBarChrome('top');
  const mutedMark = muted && (
    <>
      {/* 14 px exactly (the root font is 17 px, so size-3.5 would be ~15) */}
      <BellOff aria-hidden className="size-[14px] shrink-0 text-sub" />
      <span className="sr-only">ปิดแจ้งเตือนอยู่</span>
    </>
  );
  return (
    <header className={`relative px-[16px] pt-[calc(env(safe-area-inset-top)_+_8px)] pb-[8px] ${bar.className}`}>
      {bar.backdrop}
      {/* The empty third column keeps the title centred on the screen, as iOS centres it. */}
      <div className="relative grid min-h-12 grid-cols-[3rem_minmax(0,1fr)_3rem] items-center gap-[8px]">
        <BarButton icon={ChevronLeft} label="กลับ" onClick={onBack} />
        <div className="flex min-w-0 flex-col items-center text-center">
          {title !== undefined && title !== null && (
            <h1 className="flex max-w-full min-w-0 items-center gap-[4px] text-body font-bold text-ink">
              {onTitleTap ? (
                <button type="button" onClick={onTitleTap} className={`flex min-w-0 cursor-pointer items-center gap-[2px] rounded-[8px] ${FOCUS_RING}`}>
                  <span className="truncate">{title}</span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-sub" />
                </button>
              ) : (
                <span className="truncate">{title}</span>
              )}
              {mutedMark}
            </h1>
          )}
          <p aria-live="polite" className="max-w-full truncate text-caption text-sub">
            {subtitle}
          </p>
        </div>
      </div>
      {below && <div className="relative mt-[8px]">{below}</div>}
    </header>
  );
}
