import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';

// The kit shares one cohesion pool across the document, even across portals and native
// dialogs. Only the top surface's buttons should be able to join one another.
const Scope = createContext<symbol | null>(null);
const layers: symbol[] = [];
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function MountLayer({ id }: { id: symbol }) {
  useLayoutEffect(() => {
    layers.push(id);
    listeners.forEach(notify => notify());
    return () => {
      // A sheet can finish closing after its replacement has opened.
      layers.splice(layers.indexOf(id), 1);
      listeners.forEach(notify => notify());
    };
  }, [id]);
  return null;
}

/** Mount inside the overlay's visible content so isolation lasts through its exit animation. */
export function GlassScope({ children, active = true }: { children?: ReactNode; active?: boolean }) {
  const parent = useContext(Scope);
  const [id] = useState(() => Symbol());
  return (
    <Scope.Provider value={active ? id : parent}>
      {/* Register before descendants, even when two layers mount in the same commit. */}
      {active && <MountLayer id={id} />}
      {children}
    </Scope.Provider>
  );
}

export function useGlassSwell() {
  const id = useContext(Scope);
  const current = () => (layers.at(-1) ?? null) === id;
  return useSyncExternalStore(subscribe, current, current);
}
