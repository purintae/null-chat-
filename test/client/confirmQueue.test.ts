import { describe, expect, it } from 'vitest';
import { answerOf, createConfirmQueue, type ConfirmAnswer } from '@/client/ui/confirmQueue';

/** A queue over a fake dialog that records what it was told to show and close. */
function setup() {
  const shown: (string | null)[] = [];
  let closes = 0;
  const queue = createConfirmQueue<string>({
    show: (q) => shown.push(q),
    close: () => closes++,
  });
  return { queue, shown, closes: () => closes };
}

/** Lets resolved promises run their callbacks. */
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Tracks a promise's answer without awaiting it, so a test can check it is still pending. */
function track(p: Promise<ConfirmAnswer>) {
  const state: { done: boolean; value?: ConfirmAnswer } = { done: false };
  void p.then((value) => Object.assign(state, { done: true, value }));
  return state;
}

describe('answerOf', () => {
  it('maps the Close part values and treats anything else as dismissed', () => {
    expect(answerOf('confirm')).toBe(true);
    expect(answerOf('cancel')).toBe(false);
    expect(answerOf(undefined)).toBeNull();
    expect(answerOf('')).toBeNull();
    expect(answerOf('other')).toBeNull();
  });
});

describe('createConfirmQueue', () => {
  it('shows a question at once and resolves with the answer given', async () => {
    const { queue, shown, closes } = setup();
    const a = queue.ask('a');
    expect(shown).toEqual(['a']);
    expect(queue.current()).toBe('a');
    queue.answer(true);
    expect(closes()).toBe(1);
    await expect(a).resolves.toBe(true);
  });

  it('keeps a question current while it closes, then shows nothing', async () => {
    const { queue, shown } = setup();
    void queue.ask('a');
    queue.answer(false);
    expect(queue.current()).toBe('a');
    queue.closed();
    expect(queue.current()).toBeNull();
    expect(shown).toEqual(['a', null]);
  });

  it('asks one question at a time: the next waits until the last has closed', async () => {
    const { queue, shown } = setup();
    const a = track(queue.ask('a'));
    const b = track(queue.ask('b'));
    expect(shown).toEqual(['a']);
    queue.answer(false);
    // Still animating out: b waits.
    expect(shown).toEqual(['a']);
    queue.closed();
    expect(shown).toEqual(['a', 'b']);
    queue.answer(null);
    queue.closed();
    await flush();
    expect(a).toEqual({ done: true, value: false });
    expect(b).toEqual({ done: true, value: null });
    expect(shown).toEqual(['a', 'b', null]);
  });

  it('a question asked while the last one closes waits for it', () => {
    const { queue, shown } = setup();
    void queue.ask('a');
    queue.answer(true);
    void queue.ask('b');
    expect(shown).toEqual(['a']);
    queue.closed();
    expect(shown).toEqual(['a', 'b']);
  });

  it('answers null at once, and shows nothing, for an already aborted signal', async () => {
    const { queue, shown } = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(queue.ask('a', controller.signal)).resolves.toBeNull();
    expect(shown).toEqual([]);
    expect(queue.current()).toBeNull();
  });

  it('aborting the question on screen answers null and closes it; the next follows once closed', async () => {
    const { queue, shown, closes } = setup();
    const controller = new AbortController();
    const a = track(queue.ask('a', controller.signal));
    void queue.ask('b');
    controller.abort();
    await flush();
    expect(a).toEqual({ done: true, value: null });
    expect(closes()).toBe(1);
    expect(shown).toEqual(['a']);
    queue.closed();
    expect(shown).toEqual(['a', 'b']);
  });

  it('aborting a waiting question answers null and drops it without touching the one on screen', async () => {
    const { queue, shown, closes } = setup();
    const controller = new AbortController();
    const a = track(queue.ask('a'));
    const b = track(queue.ask('b', controller.signal));
    void queue.ask('c');
    controller.abort();
    await flush();
    expect(b).toEqual({ done: true, value: null });
    expect(a.done).toBe(false);
    expect(closes()).toBe(0);
    queue.answer(true);
    queue.closed();
    // b was dropped: c is next.
    expect(shown).toEqual(['a', 'c']);
  });

  it('settles once: a later answer or abort changes nothing', async () => {
    const { queue } = setup();
    const controller = new AbortController();
    const a = queue.ask('a', controller.signal);
    queue.answer(true);
    queue.answer(false);
    controller.abort();
    await expect(a).resolves.toBe(true);
  });

  it('a question closed without an answer is answered null', async () => {
    const { queue } = setup();
    const a = queue.ask('a');
    queue.closed();
    await expect(a).resolves.toBeNull();
  });

  describe('confirmDelay (the login approval: a tap meant for what was under the dialog)', () => {
    /** Questions are `name:delayMs`; the clock is set by the test. */
    function delayed() {
      let now = 1000;
      const shown: (string | null)[] = [];
      let closes = 0;
      const queue = createConfirmQueue<string>({
        show: (q) => shown.push(q),
        close: () => closes++,
        confirmDelay: (q) => Number(q.split(':')[1] ?? 0),
        now: () => now,
      });
      return { queue, shown, closes: () => closes, tick: (ms: number) => (now += ms) };
    }

    it('ignores a confirm in the first moments after the question shows; it stays on screen', async () => {
      const { queue, closes, tick } = delayed();
      const a = track(queue.ask('login:600'));
      tick(599);
      expect(queue.answer(true)).toBe(false);
      await flush();
      expect([a.done, closes(), queue.current()]).toEqual([false, 0, 'login:600']);
      tick(1);
      expect(queue.answer(true)).toBe(true);
      await flush();
      expect(a).toEqual({ done: true, value: true });
      expect(closes()).toBe(1);
    });

    it('cancel and dismiss work at once', async () => {
      const { queue, tick } = delayed();
      const a = queue.ask('login:600');
      tick(10);
      expect(queue.answer(false)).toBe(true);
      await expect(a).resolves.toBe(false);
      queue.closed();
      const b = queue.ask('login:600');
      expect(queue.answer(null)).toBe(true);
      await expect(b).resolves.toBeNull();
    });

    it('counts from when a waiting question comes to the front, not from when it was asked', async () => {
      const { queue, tick, shown } = delayed();
      void queue.ask('first:0');
      const second = track(queue.ask('second:600'));
      tick(5000);
      expect(queue.answer(true)).toBe(true);
      queue.closed();
      expect(shown.at(-1)).toBe('second:600');
      // The second tap of a double tap lands on the next question: ignored.
      tick(100);
      expect(queue.answer(true)).toBe(false);
      await flush();
      expect(second.done).toBe(false);
      tick(600);
      expect(queue.answer(true)).toBe(true);
      await flush();
      expect(second).toEqual({ done: true, value: true });
    });

    it('a question without a delay takes a confirm at once', async () => {
      const { queue } = delayed();
      const a = queue.ask('plain');
      expect(queue.answer(true)).toBe(true);
      await expect(a).resolves.toBe(true);
    });
  });

  it('dispose answers every question still waiting with null', async () => {
    const { queue } = setup();
    const a = queue.ask('a');
    const b = queue.ask('b');
    queue.dispose();
    await expect(a).resolves.toBeNull();
    await expect(b).resolves.toBeNull();
    expect(queue.current()).toBeNull();
  });
});
