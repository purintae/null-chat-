export type MenuPlacement = 'down' | 'up' | 'scroll';

/**
 * Where a message's action menu should open so it stays inside the visible
 * list area: below the message if it fits, otherwise above it; if neither
 * fits (a very tall message), keep it below and scroll it into view.
 *
 * `menuTop` is where the menu would start when opened downward, `anchorTop`
 * is the top of the message item it would sit above when opened upward.
 */
export function menuPlacement(
  m: { menuTop: number; menuHeight: number; anchorTop: number },
  box: { top: number; bottom: number },
): MenuPlacement {
  if (m.menuTop + m.menuHeight <= box.bottom) return 'down';
  if (m.anchorTop - m.menuHeight >= box.top) return 'up';
  return 'scroll';
}
