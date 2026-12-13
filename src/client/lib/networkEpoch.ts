import { useSyncExternalStore } from 'react';

/**
 * How many times the network came back: the browser's `online` event, and every socket open (session.tsx:
 * the server is reachable, which iOS does not always tell with `online`). A picture that failed to load (a
 * profile photo, a link preview's picture) remembers the count it failed at, so it tries again once the
 * count moves on, instead of staying an initial or a hairline for the rest of the session.
 */
let epoch = 0;
const listeners = new Set<() => void>();

export function networkBack(): void {
  epoch++;
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  if (listeners.size === 0) addEventListener('online', networkBack);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) removeEventListener('online', networkBack);
  };
}

const read = () => epoch;

export function useNetworkEpoch(): number {
  return useSyncExternalStore(subscribe, read, read);
}
