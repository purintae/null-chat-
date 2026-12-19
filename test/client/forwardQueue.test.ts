import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ForwardQueue, type Progress } from '../../src/client/lib/forwardQueue';
import { FORWARDED, FORWARD_NOTE, WITH_NOTE, type ForwardResult } from '../../src/shared/forward';
import { otherRoomToast } from '../../src/client/lib/otherRoomToast';
import { canForward, messageActions } from '../../src/client/lib/messageActions';
import { applyEvents, emptyRoom, type LocalMessage } from '../../src/client/store';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
function setup(ids = ['a', 'b', 'c', 'd']) {
  const calls: { id: string; resolve: (r: ForwardResult) => void }[] = [];
  let state: Progress;
  const queue = new ForwardQueue(
    ids,
    (id) => new Promise((resolve) => calls.push({ id, resolve })),
    (p) => {
      state = p;
    },
  );
  queue.resume();
  return {
    queue,
    calls,
    state: () => state,
    finish: async (i: number, result: ForwardResult = { status: 'sent' }) => {
      calls[i]!.resolve(result);
      await Promise.resolve();
    },
  };
}

it('uses at most three waiting slots, accepts late success, skips successful rooms on retry', async () => {
  const { calls, finish, state, queue } = setup();
  expect(calls.map((c) => c.id)).toEqual(['a', 'b', 'c']);
  await finish(1);
  expect(calls[3]!.id).toBe('d');
  await finish(2, { status: 'failed' });
  await finish(3);
  await vi.advanceTimersByTimeAsync(10000);
  expect(state().rows.get('a')).toBe('unknown');
  expect(state().phase).toBe('retry');
  queue.resume();
  expect(calls.slice(4).map((c) => c.id)).toEqual(['a', 'c']);
  await finish(0);
  await finish(4, { status: 'failed' });
  await finish(5);
  expect(state().phase).toBe('complete');
  expect(state().rows.get('a')).toBe('sent');
  expect(state().retried).toBe(true);
});
it('stops launching requests, preserves confirmed rows, and reduces remaining recipients', async () => {
  const { calls, finish, state, queue } = setup(['a', 'b', 'c', 'd', 'e']);
  queue.stop();
  await finish(1);
  await finish(2);
  await finish(0);
  queue.remove('b');
  queue.remove('d');
  expect(calls).toHaveLength(3);
  queue.resume();
  expect(calls[3]!.id).toBe('e');
  await finish(3);
  expect(state().reduced).toBe(true);
  expect(state().rows.size).toBe(4);
});
it('auto resumes only unprocessed recipients, not unknown results', async () => {
  const { calls, finish, state } = setup();
  await finish(0, { status: 'wait', retryAfterMs: 2000 });
  await finish(1, { status: 'unknown' });
  await finish(2);
  await vi.advanceTimersByTimeAsync(2000);
  expect(calls.slice(3).map((c) => c.id)).toEqual(['a', 'd']);
  await finish(3);
  await finish(4);
  expect(state().phase).toBe('retry');
});
it.each(['offline', 'stop', 'dispose'])('cancels countdown on %s', async (mode) => {
  const { calls, queue, finish } = setup(['a']);
  await finish(0, { status: 'wait', retryAfterMs: 2000 });
  if (mode === 'offline') {
    queue.connection(false);
    queue.connection(true);
  }
  if (mode === 'stop') queue.stop();
  if (mode === 'dispose') queue.dispose();
  await vi.advanceTimersByTimeAsync(3000);
  expect(calls).toHaveLength(1);
  queue.resume();
  expect(calls).toHaveLength(mode === 'dispose' ? 1 : 2);
});
it('allows a stored forward but blocks edit, unsent and system messages', () => {
  const m = { type: 'text', flags: FORWARDED, status: 'sent', deletedAt: null, text: 'text' } as LocalMessage;
  expect(canForward(m)).toBe(true);
  expect(canForward({ ...m, type: 'system' })).toBe(false);
  expect(canForward({ ...m, deletedAt: 123 })).toBe(false);
  expect(messageActions(m, { mine: true, roomOpen: true })).toMatchObject({ edit: false, unsend: true });
});
it('toasts the note only on a live pair, never on replay', () => {
  const msg = { senderId: 'peer', text: 'source', deletedAt: null, flags: FORWARDED | WITH_NOTE } as LocalMessage;
  const input = {
    events: [
      { cursor: 1, kind: 'message.created', message: msg },
      { cursor: 2, kind: 'message.created', message: { ...msg, text: 'note', flags: FORWARD_NOTE } },
    ],
    meId: 'me',
    roomId: 'to',
    chatsRootShowing: false,
    openRoomId: null,
    visible: true,
    room: { notify: 'all' },
  } as const;
  expect(otherRoomToast(input)).toBeNull();
  expect(otherRoomToast({ ...input, livePair: true })?.text).toBe('note');
});

it('does not dispatch when connectivity drops while preparing the snapshot', () => {
  const send = vi.fn(async () => ({ status: 'sent' }) as const);
  const notify = vi.fn();
  const queue = new ForwardQueue(['a'], send, notify);
  queue.connection(false);
  queue.resume();
  queue.connection(true);
  expect(send).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ phase: 'offline' }));
  queue.resume();
  expect(send).toHaveBeenCalledOnce();
  queue.dispose();
});

it('checks unknown receipts when a file is revoked, without sending again', async () => {
  const send = vi.fn().mockResolvedValueOnce({ status: 'unknown' }).mockResolvedValueOnce({ status: 'missing' });
  const receipt = vi.fn().mockResolvedValue({ sent: true });
  let state!: Progress;
  const queue = new ForwardQueue(
    ['a', 'b'],
    send,
    (p) => {
      state = p;
    },
    receipt,
  );
  queue.resume();
  await vi.advanceTimersByTimeAsync(1);
  expect(state.phase).toBe('missing');
  expect(state.rows.get('a')).toBe('sent');
  expect(receipt).toHaveBeenCalledExactlyOnceWith('a');
  queue.resume();
  expect(send).toHaveBeenCalledTimes(2);
  queue.dispose();
});

it('requests recovery before showing half a pair and accepts the complete replay exactly once', () => {
  const first = {
    kind: 'message.created',
    cursor: 1,
    message: { id: 'copy', seq: 1, flags: FORWARDED | WITH_NOTE, deletedAt: null } as LocalMessage,
  } as const;
  const note = {
    kind: 'message.created',
    cursor: 2,
    message: { id: 'note', seq: 2, flags: FORWARD_NOTE, deletedAt: null } as LocalMessage,
  } as const;
  const partial = applyEvents(emptyRoom(), [first]);
  expect(partial).toMatchObject({ cursor: 0, stale: true, order: [] });
  const recovered = applyEvents(partial, [note, first]);
  expect(recovered).toMatchObject({ cursor: 2, stale: false, order: ['copy', 'note'] });
  expect(applyEvents(recovered, [first, note])).toBe(recovered);
});
