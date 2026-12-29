import { useEffect, useReducer, type Dispatch } from 'react';
import { menuReducer, type MenuEvent, type MenuState } from '../../lib/messageActions';

/** A closing menu is gone after this long even if its fade-out never reports back. */
const CLOSED_AFTER_MS = 600;

/**
 * Which message's menu shows, if any. A closing menu leaves once its fade-out is over (`closed`), or after
 * CLOSED_AFTER_MS at most: one left mounted would hold on to the page's press-outside listener.
 */
export function useMenuState(): [MenuState<HTMLElement>, Dispatch<MenuEvent<HTMLElement>>] {
  const [menu, dispatch] = useReducer(menuReducer<HTMLElement>, null as MenuState<HTMLElement>);
  const menuId = menu?.id;
  const closing = menu !== null && !menu.open;
  useEffect(() => {
    if (!closing || menuId === undefined) return;
    const t = setTimeout(() => dispatch({ type: 'closed', id: menuId }), CLOSED_AFTER_MS);
    return () => clearTimeout(t);
  }, [closing, menuId]);
  return [menu, dispatch];
}
