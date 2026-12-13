import { lazyPage } from './lazyPage';

let chunk: Promise<typeof import('./screens/wayIn')> | undefined;

/** The way-in screens' chunk (screens/wayIn.ts), asked for once: every screen below shares the one import. */
export function loadWayIn(): Promise<typeof import('./screens/wayIn')> {
  chunk ??= import('./screens/wayIn');
  return chunk;
}

export const AddLanding = lazyPage(() => loadWayIn().then((m) => m.AddLanding));
export const Created = lazyPage(() => loadWayIn().then((m) => m.Created));
export const HaveAccount = lazyPage(() => loadWayIn().then((m) => m.HaveAccount));
export const Install = lazyPage(() => loadWayIn().then((m) => m.Install));
export const Start = lazyPage(() => loadWayIn().then((m) => m.Start));
export const Waiting = lazyPage(() => loadWayIn().then((m) => m.Waiting));

/**
 * Starts fetching the way in before a screen of it renders (App: at start-up on a device with no account
 * on record, and once the start says signed out or cannot connect; the shell: at idle, for the install
 * guide). Once it is in, its screens render without suspending. A failure is the screen's to show when it
 * renders; the stale-chunk guard (lib/staleChunk.ts) has reloaded the page once by then if it could.
 */
export function preloadWayIn(): void {
  for (const screen of [AddLanding, Created, HaveAccount, Install, Start, Waiting]) void screen.preload();
}
