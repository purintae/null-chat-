import { describe, expect, it } from 'vitest';
import { notifySettle, notifySettled, notifyShown, notifyStart, notifyToastAfter, type Notify, type NotifyTrack } from '@/client/lib/notifyTrack';

/** Starts calls 1..n on a room whose list said `server`, each asking for the given value. */
function start(server: Notify, ...values: Notify[]): NotifyTrack {
  let t: NotifyTrack | undefined;
  values.forEach((v, i) => (t = notifyStart(t, server, i + 1, v)));
  return t!;
}

describe('notifyTrack (setNotify rollback)', () => {
  it('shows a change at once', () => expect(notifyShown(start('all', 'none'))).toBe('none'));

  it('an accepted change stays and the track empties', () => {
    const t = notifySettle(start('all', 'none'), 1, true);
    expect(notifyShown(t)).toBe('none');
    expect(notifySettled(t)).toBe(true);
  });

  it('a refused change goes back to the server value', () => {
    const t = notifySettle(start('all', 'none'), 1, false);
    expect(notifyShown(t)).toBe('all');
    expect(notifySettled(t)).toBe(true);
  });

  it('two quick changes that both fail, the newer first, end on the server value', () => {
    let t = start('all', 'none', 'all');
    t = notifySettle(t, 2, false);
    // The older call is still in flight and would set 'none' if it goes through.
    expect(notifyShown(t)).toBe('none');
    t = notifySettle(t, 1, false);
    expect(notifyShown(t)).toBe('all');
    expect(notifySettled(t)).toBe(true);
  });

  it('two quick changes that both fail, the older first, end on the server value', () => {
    let t = start('none', 'all', 'none');
    t = notifySettle(t, 1, false);
    expect(notifyShown(t)).toBe('none'); // the newer call, still in flight
    t = notifySettle(t, 2, false);
    expect(notifyShown(t)).toBe('none'); // the server never changed
    t = start('all', 'none', 'all');
    t = notifySettle(notifySettle(t, 1, false), 2, false);
    expect(notifyShown(t)).toBe('all');
  });

  it('the older call accepted after the newer one failed: the server now holds the older value', () => {
    let t = start('all', 'none', 'all');
    t = notifySettle(t, 2, false);
    t = notifySettle(t, 1, true);
    expect(notifyShown(t)).toBe('none');
  });

  it('an older call accepted late never overrides a newer accepted one', () => {
    let t = start('all', 'none', 'all');
    t = notifySettle(t, 2, true);
    expect(notifyShown(t)).toBe('all');
    t = notifySettle(t, 1, true);
    expect(notifyShown(t)).toBe('all');
  });

  it('an older call failing after a newer one was accepted keeps the newer value', () => {
    let t = start('all', 'none', 'all', 'none');
    t = notifySettle(t, 3, true);
    t = notifySettle(t, 1, false);
    t = notifySettle(t, 2, false);
    expect(notifyShown(t)).toBe('none');
    expect(notifySettled(t)).toBe(true);
  });

  it('a call started while others are in flight keeps the first confirmed value, not the shown one', () => {
    const first = notifyStart(undefined, 'all', 1, 'none');
    // The list now shows 'none' (the overlay); the second call must not take that as the server's.
    const t = notifyStart(first, 'none', 2, 'all');
    expect(t.confirmed).toBe('all');
    expect(notifyShown(notifySettle(notifySettle(t, 1, false), 2, false))).toBe('all');
  });

  it('settling an unknown call changes nothing', () => {
    const t = start('all', 'none');
    expect(notifySettle(t, 9, false)).toBe(t);
  });
});

describe('notifyToastAfter (the failure toast and its retry)', () => {
  it('the latest choice refused shows the toast; accepted, it closes one', () => {
    const t = start('all', 'none');
    expect(notifyToastAfter(notifySettle(t, 1, false), 1, false)).toBe('show');
    expect(notifyToastAfter(notifySettle(t, 1, true), 1, true)).toBe('dismiss');
  });

  it('call 1 fails, then a later toggle is accepted: the old toast closes, nothing retries call 1', () => {
    let t = notifySettle(start('all', 'none'), 1, false);
    expect(notifyToastAfter(t, 1, false)).toBe('show');
    // The track went (nothing in flight); the next toggle starts a new one from the list's value.
    t = notifyStart(undefined, 'all', 2, 'none');
    t = notifySettle(t, 2, true);
    expect(notifyToastAfter(t, 2, true)).toBe('dismiss');
    expect(notifyShown(t)).toBe('none');
  });

  it('an older call never speaks for the room: its failure is not the latest choice', () => {
    let t = start('all', 'none', 'all');
    t = notifySettle(t, 1, false);
    expect(notifyToastAfter(t, 1, false)).toBe('none');
    t = notifySettle(t, 2, false);
    expect(notifyToastAfter(t, 2, false)).toBe('show');
  });

  it("the latest choice refused while an older call is in flight keeps its toast when the older one lands", () => {
    let t = start('all', 'none', 'all');
    t = notifySettle(t, 2, false);
    expect(notifyToastAfter(t, 2, false)).toBe('show');
    t = notifySettle(t, 1, true);
    // Call 1 is in, so the room shows 'none'; the toast still offers the latest choice ('all').
    expect(notifyToastAfter(t, 1, true)).toBe('none');
    expect(notifyShown(t)).toBe('none');
  });
});
