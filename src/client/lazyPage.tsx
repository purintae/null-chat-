import { createElement, lazy, type ComponentType } from 'react';
import { noteChunkFailure } from './lib/staleChunk';

/** A component in its own chunk, with `preload` to start fetching it before it renders. */
export type LazyPage<P extends object> = ComponentType<P> & { preload(): Promise<void> };

/**
 * A screen in its own chunk. Rendered before its code is in, it suspends (the nearest Suspense shows
 * its fallback). Once the code is in (`preload`, or an earlier render), it renders at once: React.lazy
 * alone suspends once even for an import that has already resolved, which would show the fallback
 * for a frame. A failed import is not kept: a preload that failed (the shell's idle prefetch) leaves the
 * page to ask again when it renders. The stale-chunk guard hears of each failure (lib/staleChunk.ts): one
 * no render waited for is no reason for it to reload a working app. A page whose own render failed keeps
 * that failure (React.lazy does, which also keeps React's re-render after it from fetching again in a
 * loop): its boundary shows it, and the guard has reloaded once for it if it could.
 */
export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>): LazyPage<P> {
  let loaded: ComponentType<P> | null = null;
  let loading: Promise<ComponentType<P>> | null = null;
  /** A render waits for the code in flight, not only a preload. */
  let waited = false;
  const fetchCode = () => {
    loading ??= load().then(
      (component) => (loaded = component),
      (err: unknown) => {
        noteChunkFailure(err, waited);
        loading = null;
        waited = false;
        throw err;
      },
    );
    return loading;
  };
  const Lazy = lazy(() => {
    waited = true;
    return fetchCode().then((component) => ({ default: component }));
  });
  // The lazy wrapper is only ever rendered while the code is pending (`loaded` is set before the wrapper's
  // own promise resolves), so it suspends and never commits: React's retry renders Page again, which then
  // mounts the component itself, and later renders keep that type. Nothing relies on React reconciling a
  // committed lazy fiber with the component it resolved to (its rule goes the other way: a new lazy element
  // against an old fiber of the resolved type).
  function Page(props: P) {
    return createElement(loaded ?? (Lazy as ComponentType<P>), props);
  }
  return Object.assign(Page, {
    preload: () =>
      fetchCode().then(
        () => undefined,
        () => undefined,
      ),
  });
}
