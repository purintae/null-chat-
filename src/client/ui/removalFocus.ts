import { useEffect, useRef, type RefObject } from 'react';
import { whenDialogGone } from './confirm';

/**
 * Focus after a row of a list leaves it (an unblock, a device signed out): the pressed button went
 * with the row, so focus goes to the button of the row now in its place (or the new last one), or
 * to the page's title when the list is empty. It waits for the list to render without the row and
 * for any alert dialog to finish closing, and it never takes focus the user has moved meanwhile.
 * Rows are `<li data-key={key}>` inside `list`. Call the returned function once the removal is done.
 */
export function useRemovalFocus(list: RefObject<HTMLElement | null>): (key: string) => void {
  const pending = useRef<{ key: string; at: number } | null>(null);

  useEffect(() => {
    const p = pending.current;
    if (!p || rowOf(list.current, p.key)) return;
    pending.current = null;
    void whenDialogGone().then(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      const buttons = [...(list.current?.querySelectorAll<HTMLElement>('li[data-key] button') ?? [])];
      const next = buttons[Math.min(p.at, buttons.length - 1)];
      if (next) return next.focus({ preventScroll: true });
      // The title AppShell focuses when the page opens (it has tabindex -1 from then on).
      const title = document.querySelector<HTMLElement>('.nav-page h1');
      if (title && !title.hasAttribute('tabindex')) title.tabIndex = -1;
      title?.focus({ preventScroll: true });
    });
  });

  return (key: string) => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('li[data-key]') ?? [])];
    pending.current = { key, at: Math.max(0, rows.findIndex((li) => li.dataset.key === key)) };
  };
}

function rowOf(list: HTMLElement | null, key: string): Element | null {
  return list?.querySelector(`li[data-key="${CSS.escape(key)}"]`) ?? null;
}
