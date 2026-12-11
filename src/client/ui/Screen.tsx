import { useState, type ReactNode } from 'react';

/**
 * Room under the content for the floating tab bar (ui/TabBar.tsx) and the safe area, plus the scroll
 * edge's 28 px fade, so the last row can scroll clear of both. The bar is 3.5rem (its top padding,
 * the capsule's padding and its 2.5rem tabs) + 10 px (8 px under it, the capsule's 2 px border); in
 * rem, it grows with the iOS text size, so this room grows with it.
 */
const OVER_TAB_BAR = 'pb-[calc(env(safe-area-inset-bottom)_+_3.5rem_+_38px)]';
const PLAIN_END = 'pb-[calc(env(safe-area-inset-bottom)_+_24px)]';

/**
 * One screen: its only scroll container (spec 14: overscroll contained; the body never scrolls)
 * with the bar (LargeTitleBar or NavBar) sticky over the top, so the list scrolls under its
 * scroll edge. At rest nothing is under the bar yet, so its edge stays hidden (styles.css,
 * `data-scroll-top`) and the first row is not blurred. `tabBar` leaves room for the tab bar.
 */
export function Screen({ bar, children, tabBar = false }: { bar: ReactNode; children: ReactNode; tabBar?: boolean }) {
  const [atTop, setAtTop] = useState(true);
  return (
    <div
      data-scroll-top={atTop ? '' : undefined}
      onScroll={(event) => setAtTop(event.currentTarget.scrollTop <= 0)}
      className="h-full overflow-y-auto overscroll-contain"
    >
      <div className="sticky top-0 z-10">{bar}</div>
      <div className={tabBar ? OVER_TAB_BAR : PLAIN_END}>{children}</div>
    </div>
  );
}
