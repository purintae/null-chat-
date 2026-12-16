import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { useLayout } from '../ui/layout';
import { NavProvider } from './NavProvider';
import type { Route } from './routes';

/** Tells LayoutNav that a signed-in shell is on screen (+1 as it mounts, -1 as it goes). */
const ShellMark = createContext<((delta: 1 | -1) => void) | null>(null);

/**
 * The navigator, told whether to follow the desktop rules (desktop spec 6): only while the signed-in
 * shell is on screen (useSignedInShell) in a wide window. The screens before sign-in keep the phone's
 * rules at any width (spec 8), as the shell that would show them side by side is not there. A resize
 * across the edge, signing in or signing out re-renders it with the new `wide` (same element, so it
 * is not remounted and keeps the open screen, the tab and the stack).
 */
export function LayoutNav({ initial, children }: { initial: Route; children: ReactNode }) {
  const layout = useLayout();
  const [shells, setShells] = useState(0);
  const mark = useCallback((delta: 1 | -1) => setShells((n) => n + delta), []);
  return (
    <ShellMark value={mark}>
      <NavProvider initial={initial} wide={layout !== 'narrow' && shells > 0}>
        {children}
      </NavProvider>
    </ShellMark>
  );
}

/**
 * Called by the signed-in shell: while it is mounted, the navigator above follows the desktop rules
 * in a wide window. A layout effect, so the switch lands before the shell's first paint. Without a
 * LayoutNav above (a test's bare NavProvider) it does nothing.
 */
export function useSignedInShell(): void {
  const mark = useContext(ShellMark);
  useLayoutEffect(() => {
    if (!mark) return;
    mark(1);
    return () => mark(-1);
  }, [mark]);
}
