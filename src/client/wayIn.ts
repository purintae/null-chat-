import { lazy } from 'react';

let chunk: Promise<typeof import('./screens/wayIn')> | undefined;

/** The way-in screens' chunk (screens/wayIn.ts), asked for once: every lazy screen below shares the one import. */
export function loadWayIn(): Promise<typeof import('./screens/wayIn')> {
  chunk ??= import('./screens/wayIn');
  return chunk;
}

/**
 * Starts fetching the way in before a screen of it renders (App: at start-up on a device with no account
 * on record, and once the start says signed out or cannot connect). A failure is the lazy screen's to show
 * when it renders; the stale-chunk guard (lib/staleChunk.ts) has reloaded the page once by then if it could.
 */
export function preloadWayIn(): void {
  loadWayIn().catch(() => {});
}

export const AddLanding = lazy(() => loadWayIn().then((m) => ({ default: m.AddLanding })));
export const Created = lazy(() => loadWayIn().then((m) => ({ default: m.Created })));
export const HaveAccount = lazy(() => loadWayIn().then((m) => ({ default: m.HaveAccount })));
export const Install = lazy(() => loadWayIn().then((m) => ({ default: m.Install })));
export const Start = lazy(() => loadWayIn().then((m) => ({ default: m.Start })));
export const Waiting = lazy(() => loadWayIn().then((m) => ({ default: m.Waiting })));
