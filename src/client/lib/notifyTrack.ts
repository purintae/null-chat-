import type { RoomSummary } from '@/shared/protocol';

export type Notify = RoomSummary['notify'];

/**
 * One room's notification setting while changes to it are in flight (spec 6.4). Each change is a
 * numbered call (numbers only grow). The screen shows the newest call still in flight, else what
 * the server last confirmed, so two quick changes that fail in any order end on the server's value,
 * never on one the server turned down. Pure: rooms.tsx holds one per room.
 */
export interface NotifyTrack {
  /** The last value the server confirmed: the list's value when the first change started, or a call it accepted. */
  confirmed: Notify;
  /** The call that set `confirmed` (0: the list). An accepted call never overrides a newer accepted one. */
  confirmedCall: number;
  /** Calls still in flight, by number. */
  pending: ReadonlyMap<number, Notify>;
}

/** A change starts. Without a track the list's value (no change in flight, so the server's) is the confirmed one. */
export function notifyStart(track: NotifyTrack | undefined, listValue: Notify, call: number, value: Notify): NotifyTrack {
  const base = track ?? { confirmed: listValue, confirmedCall: 0, pending: new Map() };
  return { ...base, pending: new Map(base.pending).set(call, value) };
}

/** A change's answer: accepted, it becomes the confirmed value unless a newer call was already accepted. */
export function notifySettle(track: NotifyTrack, call: number, ok: boolean): NotifyTrack {
  const value = track.pending.get(call);
  if (value === undefined) return track;
  const pending = new Map(track.pending);
  pending.delete(call);
  if (ok && call > track.confirmedCall) return { confirmed: value, confirmedCall: call, pending };
  return { ...track, pending };
}

/** What the screen shows: the newest call in flight, unless a newer one is already confirmed. */
export function notifyShown(track: NotifyTrack): Notify {
  let newest = track.confirmedCall;
  let shown = track.confirmed;
  for (const [call, value] of track.pending) {
    if (call > newest) {
      newest = call;
      shown = value;
    }
  }
  return shown;
}

/** Nothing in flight: the track can go (the list now holds the confirmed value). */
export function notifySettled(track: NotifyTrack): boolean {
  return track.pending.size === 0;
}
