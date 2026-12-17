import { Suspense, useEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Button } from './Button';
import { LoadFailed } from './LoadError';
import { InWayIn } from './inWayIn';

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
 * as wide as the signed-in app's (on a computer, a card 680 px tall centred on screen: `auth-card`,
 * styles.css, F14), the screen inside sliding with the navigator's page transitions
 * (`nav-page`, styles.css). A new `screenKey` is a new screen: its title (h1) takes focus, so
 * keyboard and screen reader users start there, as on the shell's pages. The first screen takes it
 * only with `focusFirst` (the screen after signing up replaces the one that had focus; a page load
 * moves nothing).
 *
 * A way-in screen may still be loading (client/wayIn.ts: the way in is its own chunk): until it is in,
 * the app's "กำลังโหลด…", never a blank screen. That boundary sits outside the frame's focus rule, so
 * the frame mounts (or changes screen) together with the loaded screen, and the focus lands on that
 * screen's title, never on the fallback. Code that cannot load (offline, or an old page after a deploy
 * once lib/staleChunk.ts has reloaded it): "เชื่อมต่อไม่ได้", whose ลองใหม่ reloads the page (a failed
 * import() is not fetched again).
 */
export function AuthFrame(props: { screenKey: string; focusFirst?: boolean; children: ReactNode }) {
  return (
    <LoadFailed failed={bootFailed(() => location.reload())}>
      <Suspense fallback={bootLoading()}>
        <Frame {...props} />
      </Suspense>
    </LoadFailed>
  );
}

function Frame({ screenKey, focusFirst = false, children }: { screenKey: string; focusFirst?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTitle(ref, screenKey, focusFirst);
  return (
    <div className="app-shell auth-card relative mx-auto w-full max-w-[560px] overflow-clip min-[600px]:border-x min-[600px]:border-line">
      <div key={screenKey} ref={ref} className="nav-page absolute inset-0 bg-bg">
        {/* Its sheets know they open over the way in (a dialog on a computer: BottomSheet). */}
        <InWayIn.Provider value>{children}</InWayIn.Provider>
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

/**
 * The app's start: "กำลังโหลด…" in the way-in frame (also while a way-in screen's code is on its way).
 * An element, not a component: App's start and its "เชื่อมต่อไม่ได้" are one frame ("boot"), so the
 * failure's title takes focus as a new screen would.
 */
export function bootLoading(): ReactElement {
  return (
    <AuthFrame key="boot" screenKey="loading">
      <AuthScreen>
        <p role="status" className="text-secondary text-sub">
          กำลังโหลด…
        </p>
      </AuthScreen>
    </AuthFrame>
  );
}

/** "เชื่อมต่อไม่ได้" with its retry, in bootLoading's frame. */
export function bootFailed(onRetry: () => void): ReactElement {
  return (
    <AuthFrame key="boot" screenKey="error">
      <AuthScreen>
        <h1 className="text-title font-bold text-ink">เชื่อมต่อไม่ได้</h1>
        <p className="mt-[8px] text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
        <div className="mt-[16px]">
          <Button label="ลองใหม่" onClick={onRetry} />
        </div>
      </AuthScreen>
    </AuthFrame>
  );
}
