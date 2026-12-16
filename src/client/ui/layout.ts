import { useSyncExternalStore } from 'react';

/**
 * Which of the three layouts the window is wide enough for: `narrow` is the phone layout (one
 * screen at a time), `wide` adds the persistent navigator beside the room, and `dock` also docks
 * the room panel on the right. The edges are px media queries (the root font is 17 px, so they
 * do not move with it); `layoutFor` and `useLayout` read the same two numbers.
 */
export type Layout = 'narrow' | 'wide' | 'dock';

export const WIDE_MIN = 800;
export const DOCK_MIN = 1280;

export function layoutFor(width: number): Layout {
  if (width >= DOCK_MIN) return 'dock';
  if (width >= WIDE_MIN) return 'wide';
  return 'narrow';
}

const queries = (): MediaQueryList[] | null =>
  typeof window === 'undefined' || typeof window.matchMedia !== 'function'
    ? null
    : [window.matchMedia(`(min-width: ${WIDE_MIN}px)`), window.matchMedia(`(min-width: ${DOCK_MIN}px)`)];

function subscribe(onChange: () => void): () => void {
  const lists = queries();
  if (!lists) return () => {};
  for (const list of lists) list.addEventListener('change', onChange);
  return () => {
    for (const list of lists) list.removeEventListener('change', onChange);
  };
}

function snapshot(): Layout {
  const lists = queries();
  if (!lists) return 'narrow';
  return lists[1].matches ? 'dock' : lists[0].matches ? 'wide' : 'narrow';
}

/** The current layout, re-rendering when the window crosses an edge. Without matchMedia it is `narrow`. */
export function useLayout(): Layout {
  return useSyncExternalStore(subscribe, snapshot, () => 'narrow');
}
