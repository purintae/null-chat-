import { createElement, lazy, type ComponentType } from 'react';

/** A component in its own chunk, with `preload` to start fetching it before it renders. */
export type LazyPage<P extends object> = ComponentType<P> & { preload(): Promise<void> };

/**
 * A screen in its own chunk. Rendered before its code is in, it suspends (the nearest Suspense shows
 * its fallback). Once the code is in (`preload`, or an earlier render), it renders at once: React.lazy
 * alone suspends once even for an import that has already resolved, which would show the fallback
 * for a frame. A failed import is not tried again (the stale-chunk guard and the boundaries handle it).
 */
export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>): LazyPage<P> {
  let loaded: ComponentType<P> | null = null;
  let loading: Promise<ComponentType<P>> | null = null;
  const fetchCode = () => {
    loading ??= load().then((component) => (loaded = component));
    return loading;
  };
  const Lazy = lazy(() => fetchCode().then((component) => ({ default: component })));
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
