/**
 * The point-in-time-recovery calls a Durable Object makes on its own storage. A member of each
 * object, so tests can replace it: local dev has no PITR (no durable log), so there the real calls fail.
 */
export interface Pitr {
  /** Bookmark of the object's state at `at` (epoch ms, within the last 30 days). Read-only. */
  bookmarkForTime(at: number): Promise<string>;
  /** Arms a restore to `bookmark` for the next session; returns the undo bookmark (just before the restore). */
  armRestore(bookmark: string): Promise<string>;
  /** Restarts the object soon, which completes an armed restore. Never synchronous: the caller's reply goes first. */
  restart(): void;
}

/**
 * Delay between replying to `pitrRestore` and aborting the object: the abort breaks whatever the
 * object is still doing, so the reply carrying the undo bookmark must have left first.
 */
export const PITR_RESTART_DELAY_MS = 100;

export function storagePitr(ctx: DurableObjectState): Pitr {
  return {
    bookmarkForTime: (at) => ctx.storage.getBookmarkForTime(at),
    armRestore: (bookmark) => ctx.storage.onNextSessionRestoreBookmark(bookmark),
    restart: () => {
      setTimeout(() => ctx.abort('pitr restore'), PITR_RESTART_DELAY_MS);
    },
  };
}
