/** True at most once per `intervalMs`; call it on every keystroke. */
export function createThrottle(intervalMs: number, now: () => number = Date.now): () => boolean {
  let last = Number.NEGATIVE_INFINITY;
  return () => {
    const t = now();
    if (t - last < intervalMs) return false;
    last = t;
    return true;
  };
}

/**
 * Collects the highest value pushed and flushes it at most once per `intervalMs`:
 * immediately when idle, otherwise at the end of the window.
 */
export function createMaxBatcher(intervalMs: number, flush: (value: number) => void) {
  let pending: number | null = null;
  let last = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function run() {
    timer = undefined;
    if (pending === null) return;
    const v = pending;
    pending = null;
    last = Date.now();
    flush(v);
  }

  return {
    push(value: number) {
      pending = pending === null ? value : Math.max(pending, value);
      if (timer !== undefined) return;
      const wait = last + intervalMs - Date.now();
      if (wait <= 0) run();
      else timer = setTimeout(run, wait);
    },
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      pending = null;
    },
  };
}
