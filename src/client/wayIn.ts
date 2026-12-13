import { lazyPage } from './lazyPage';

let chunk: Promise<typeof import('./screens/wayIn')> | undefined;

/**
 * The way-in screens' chunk (screens/wayIn.ts), asked for once: every screen below shares the one import.
 * A failed one is not kept, so the next screen to ask fetches it again.
 */
export function loadWayIn(): Promise<typeof import('./screens/wayIn')> {
  chunk ??= import('./screens/wayIn').catch((err: unknown) => {
    chunk = undefined;
    throw err;
  });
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
 * guide). Once it is in, its screens render without suspending. A failure is not kept: a screen that
 * renders asks again, and if that fails too it shows the failure (the stale-chunk guard, lib/staleChunk.ts,
 * reloads the page once for it first if it can).
 */
export function preloadWayIn(): void {
  for (const screen of [AddLanding, Created, HaveAccount, Install, Start, Waiting]) void screen.preload();
}
