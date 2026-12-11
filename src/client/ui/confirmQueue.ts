/** true = confirm pressed · false = cancel pressed · null = dismissed (Escape, ⌘., abort, page left). */
export type ConfirmAnswer = boolean | null;

/** The dialog's Close part `value` → the answer. Escape and other dismissals report none. */
export function answerOf(returnValue: unknown): ConfirmAnswer {
  return returnValue === 'confirm' ? true : returnValue === 'cancel' ? false : null;
}

/** What the queue asks of the dialog that shows its questions. */
export interface ConfirmView<T> {
  /** Show this question (open), or nothing (`null`: the queue is empty). */
  show(question: T | null): void;
  /** Close the question on screen without an answer from it (its signal aborted). */
  close(): void;
  /**
   * How long (ms) after a question comes on screen a confirm is ignored: a tap meant for what was
   * under the dialog, or the second tap of a double tap landing on the next question. None by default.
   */
  confirmDelay?(question: T): number;
  /** The clock, in ms (tests set it). */
  now?(): number;
}

export interface ConfirmQueue<T> {
  /** Ask; resolves once with the answer. An aborted `signal` answers null (and drops or closes the question). */
  ask(question: T, signal?: AbortSignal): Promise<ConfirmAnswer>;
  /**
   * The question on screen answered (also while it animates out it stays current). False when a
   * confirm came within its `confirmDelay`: it is ignored and the question stays on screen.
   */
  answer(answer: ConfirmAnswer): boolean;
  /** The dialog finished closing: the next question, if any, is shown. */
  closed(): void;
  /** The question on screen, or null. */
  current(): T | null;
  /** The page is leaving: every question still waiting is answered null. */
  dispose(): void;
}

type Entry<T> = { question: T; settle(answer: ConfirmAnswer): void };

/**
 * One question at a time (R3). Framework-free so its rules are unit-tested; ConfirmProvider
 * drives it from the dialog's events. A question stays current from `show` until `closed()`,
 * so a new one asked while the last one animates out waits for it.
 */
export function createConfirmQueue<T>(view: ConfirmView<T>): ConfirmQueue<T> {
  let waiting: Entry<T>[] = [];
  let current: Entry<T> | null = null;
  const now = view.now ?? (() => performance.now());
  /** When `current` came on screen. */
  let shownAt = 0;

  const advance = () => {
    current = waiting.shift() ?? null;
    shownAt = now();
    view.show(current ? current.question : null);
  };

  return {
    ask(question, signal) {
      return new Promise<ConfirmAnswer>((resolve) => {
        if (signal?.aborted) return resolve(null);
        let settled = false;
        const entry: Entry<T> = {
          question,
          settle(answer) {
            if (settled) return;
            settled = true;
            signal?.removeEventListener('abort', onAbort);
            resolve(answer);
          },
        };
        function onAbort() {
          entry.settle(null);
          if (current === entry) view.close();
          else waiting = waiting.filter((e) => e !== entry);
        }
        signal?.addEventListener('abort', onAbort, { once: true });
        waiting.push(entry);
        if (current === null) advance();
      });
    },
    answer(answer) {
      if (answer === true && current && now() - shownAt < (view.confirmDelay?.(current.question) ?? 0)) return false;
      current?.settle(answer);
      view.close();
      return true;
    },
    closed() {
      // Closed some other way than an answer or an abort: it still gets one.
      current?.settle(null);
      advance();
    },
    current() {
      return current ? current.question : null;
    },
    dispose() {
      current?.settle(null);
      for (const e of waiting) e.settle(null);
      current = null;
      waiting = [];
    },
  };
}
