import { useNav } from '../nav/NavProvider';
import type { Route } from '../nav/routes';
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
