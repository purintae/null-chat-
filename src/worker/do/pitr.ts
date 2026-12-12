/**
 * The point-in-time-recovery calls a Durable Object makes on its own storage. A member of each
 * object, so tests can replace it: local dev has no PITR (no durable log), so there the real calls fail.
 */
export interface Pitr {
  /** Bookmark of the object's state now. Read-only. */
  currentBookmark(): Promise<string>;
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
    currentBookmark: () => ctx.storage.getCurrentBookmark(),
    bookmarkForTime: (at) => ctx.storage.getBookmarkForTime(at),
    armRestore: (bookmark) => ctx.storage.onNextSessionRestoreBookmark(bookmark),
    restart: () => {
      setTimeout(() => ctx.abort('pitr restore'), PITR_RESTART_DELAY_MS);
    },
  };
}

/** An error's message for a response body: never more than 200 characters. */
export function errorDetail(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 200);
}

/**
 * What `pitrRestore` answers. `restarted`: the caller named an older session of the object, so
 * nothing was armed here. `arm_failed`: arming was refused (e.g. a bad bookmark) and nothing is
 * armed. `other_bookmark`: this session is already armed with another bookmark (`armed` is that one).
 */
export type ArmResult<A> =
  | ({ ok: true } & A)
  | { ok: false; reason: 'restarted' }
  | { ok: false; reason: 'arm_failed'; detail: string }
  | { ok: false; reason: 'other_bookmark'; armed: A };

/**
 * The one restore a session may arm. Arming again with the same bookmark is idempotent (same
 * result, restart scheduled again), concurrent calls share one arming, and a failed arming leaves
 * nothing armed. `active` is true from the moment arming starts: callers freeze writes on it.
 */
export class ArmedRestore<A> {
  private state: { bookmark: string; result: Promise<A> } | null = null;

  get active(): boolean {
    return this.state !== null;
  }

  async arm(pitr: Pitr, bookmark: string, build: (undo: string) => A): Promise<ArmResult<A>> {
    let state = this.state;
    if (!state) {
      const result = pitr.armRestore(bookmark).then(build);
      const started = { bookmark, result };
      this.state = started;
      state = started;
      result.catch(() => {
        if (this.state === started) this.state = null;
      });
    }
    let armed: A;
    try {
      armed = await state.result;
    } catch (err) {
      return { ok: false, reason: 'arm_failed', detail: errorDetail(err) };
    }
    // Every answer schedules the restart again: the restart is what completes the restore.
    pitr.restart();
    return state.bookmark === bookmark ? { ok: true, ...armed } : { ok: false, reason: 'other_bookmark', armed };
  }
}
