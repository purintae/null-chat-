import { useNav } from '../nav/NavProvider';
import type { Route, Tab } from '../nav/routes';
import { useLayout } from '../ui/layout';

/**
 * The page open in the main area beside the tab's list (desktop spec 5.3): the bottom of the stack,
 * so a page stacked over it, or the viewer over a room, still counts as that page. The list's row
 * for it is marked. Null on the phone layout, where the page covers the list and nothing is marked.
 */
export function useOpenPage(): Route | null {
  const nav = useNav();
  return useLayout() === 'narrow' ? null : nav.first;
}

/**
 * Whether a tab's list is on screen (R13): on the phone only on the tab's root (a page covers it);
 * on the desktop layouts whenever the tab is the selected one, whatever is open beside it.
 */
export function useListShowing(tab: Tab): boolean {
  const nav = useNav();
  const narrow = useLayout() === 'narrow';
  return nav.tab === tab && (!narrow || nav.depth === 0);
}
