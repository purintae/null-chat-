import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

/**
 * A screen of the way in (sign-up, the install guide, "มีบัญชีอยู่แล้ว"…): its only scroll container
 * (spec 14), 24 px at the sides (spec 10.3), the content from the top and `footer` (the screen's
 * buttons) at the bottom of the screen, under the content when it is taller than the screen.
 * With `bar` (a NavBar) the bar sticks over the top; without one the content starts clear of the
 * status bar. Fills its parent.
 */
export function AuthScreen({ bar, children, footer }: { bar?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  // As on Screen: the bar's scroll edge shows only once something has scrolled under it.
  const [atTop, setAtTop] = useState(true);
  return (
    <div
      data-scroll-top={atTop ? '' : undefined}
      onScroll={(event) => setAtTop(event.currentTarget.scrollTop <= 0)}
      className="h-full overflow-y-auto overscroll-contain"
    >
      {/* overflow-clip (not hidden: no second scroll container, the bar still sticks): a glass
          button's canvas reaches past it, which made a screen that fits scroll by a few px. */}
      <div className="flex min-h-full flex-col overflow-clip">
        {bar ? <div className="sticky top-0 z-10">{bar}</div> : <div aria-hidden className="h-[calc(env(safe-area-inset-top)_+_56px)] shrink-0" />}
        <div className={`flex-1 px-[24px] ${bar ? 'pt-[8px]' : ''}`}>{children}</div>
        {footer && <div className="px-[24px] pt-[24px] pb-[calc(env(safe-area-inset-bottom)_+_16px)]">{footer}</div>}
      </div>
    </div>
  );
}

/**
 * The frame the way-in screens (and the steps right after signing up) show in: one centred column
 * as wide as the signed-in app's, the screen inside sliding with the navigator's page transitions
 * (`nav-page`, styles.css). A new `screenKey` is a new screen: its title (h1) takes focus, so
 * keyboard and screen reader users start there, as on the shell's pages. The first screen takes it
 * only with `focusFirst` (the screen after signing up replaces the one that had focus; a page load
 * moves nothing).
 */
export function AuthFrame({ screenKey, focusFirst = false, children }: { screenKey: string; focusFirst?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTitle(ref, screenKey, focusFirst);
  return (
    <div className="app-shell relative mx-auto w-full max-w-[560px] overflow-clip min-[600px]:border-x min-[600px]:border-line">
      <div key={screenKey} ref={ref} className="nav-page absolute inset-0 bg-bg">
        {children}
      </div>
    </div>
  );
}

function useFocusTitle(ref: RefObject<HTMLElement | null>, key: string, focusFirst: boolean) {
  const shown = useRef(focusFirst ? null : key);
  useEffect(() => {
    if (key === shown.current) return;
    shown.current = key;
    const target = ref.current?.querySelector<HTMLElement>('h1');
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }, [ref, key]);
}
