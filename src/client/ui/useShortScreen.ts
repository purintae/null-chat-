import { useSyncExternalStore } from 'react';
import { isShortScreen } from '../lib/room';

/**
 * Whether the screen is short for its text (F16, `isShortScreen`): the visible height (the visual
 * viewport, which shrinks while the iPhone keyboard is up) against the root font, which follows the
 * iOS text size. Read again on a resize of the window or the visual viewport, and on coming back to
 * the app, since changing the text size in Settings fires no resize (again a frame later too, in case
 * the new size lands after the event).
 */
function snapshot(): boolean {
  if (typeof window === 'undefined') return false;
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 17;
  return isShortScreen(window.visualViewport?.height ?? window.innerHeight, root);
}

export function subscribeScreenSize(onChange: () => void): () => void {
  const vv = window.visualViewport ?? null;
  let frame = 0;
  const onVisible = () => {
    onChange();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(onChange);
  };
  window.addEventListener('resize', onChange);
  vv?.addEventListener('resize', onChange);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', onChange);
    vv?.removeEventListener('resize', onChange);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

export function useShortScreen(): boolean {
  return useSyncExternalStore(subscribeScreenSize, snapshot, () => false);
}
