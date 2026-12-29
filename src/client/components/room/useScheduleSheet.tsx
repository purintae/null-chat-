import { lazy, Suspense, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { SCHEDULED_MAX } from '@/shared/limits';
import { serverNow } from '../../clock';
import { scheduledText } from '../../lib/schedule';
import { useRoomsData, type ScheduleOutcome } from '../../rooms';
import { toast } from '../../ui/toast';

const ScheduleSheet = lazy(() => import('./ScheduleSheet'));

export const WAS_SENT = 'ข้อความนี้ส่งไปแล้ว';
export const IS_GONE = 'ข้อความนี้ถูกยกเลิกไปแล้ว';
const FAILED = 'ตั้งเวลาไม่ได้ ลองอีกครั้ง';
const TOLD: Record<Exclude<ScheduleOutcome, 'done'>, string> = {
  failed: FAILED,
  unavailable: FAILED,
  full: `ห้องนี้มีข้อความรอส่งครบ ${SCHEDULED_MAX} แล้ว`,
  sent: WAS_SENT,
  gone: IS_GONE,
  trying: FAILED,
  unknown: 'ยังไม่รู้ว่าตั้งเวลาสำเร็จไหม ลองอีกครั้งได้',
};
/** One toast for all that is said of messages that wait: the last answer is the one that counts. */
export const SCHEDULE_TOAST = 'schedule';

export interface TimeRequest {
  /** The time set before. */
  initial?: number;
  /** The composer's words, when it is those that are scheduled: a lost answer to them can be settled later. */
  text?: string;
  /** Schedules it, and says how that went. */
  choose(at: number): Promise<ScheduleOutcome>;
  /** The time was taken, or the message is in the room already. Runs after the room was left too, and can run twice. */
  done(): void;
}

interface Shown extends TimeRequest {
  key: number;
  open: boolean;
  busy: boolean;
  /** The time that was chosen. */
  at?: number;
  /** Just in, and not dealt with yet. */
  outcome?: ScheduleOutcome;
  /** Something had the focus when it was asked for. */
  hadFocus: boolean;
}

/**
 * The sheet that picks a time, and what each answer does (send options spec 3): it closes when there is nothing
 * left to pick, stays with everything as it was otherwise, and a toast says what went wrong. The answer to a room
 * that was left by then says nothing.
 */
export function useScheduleSheet({ roomId }: { roomId: string }): {
  sheet: ReactNode;
  /** The sheet is over the room. */
  covering: boolean;
  pick(o: TimeRequest): void;
  /** Something was sent as usual: a word that nobody knows how the schedule went is out of date. */
  sent(): void;
} {
  const settled = useRoomsData().settledSchedule(roomId);
  const [shown, setShown] = useState<Shown | null>(null);
  const keys = useRef(0);
  /**
   * The sheet that takes no other choice: from a press until its answer is on screen, and for good once it is over.
   * Not state: what is on screen can be a render behind, and a press on it must not schedule a second message.
   */
  const taken = useRef<number | null>(null);
  /** The last word was that nobody knows. */
  const doubt = useRef(false);

  async function choose(request: Shown, at: number) {
    if (!request.open || taken.current === request.key) return;
    taken.current = request.key;
    setShown({ ...request, busy: true, at });
    const outcome = await request.choose(at);
    // At once: the room can have been left, and then nothing below runs any more.
    if (outcome === 'done' || outcome === 'sent') request.done();
    setShown((s) => (s?.key === request.key ? { ...s, outcome } : s));
  }

  // What the reader sees of it waits for a render: that it was settled after all can be news of the same moment.
  useLayoutEffect(() => {
    if (!shown?.open) return;
    const known = settled !== undefined && settled.text === shown.text?.trim();
    const outcome = known ? 'done' : shown.outcome;
    if (!outcome) return;
    const over = outcome === 'done' || outcome === 'sent' || outcome === 'gone';
    taken.current = over ? shown.key : null;
    setShown({ ...shown, open: !over, busy: false, outcome: undefined });
    if (known) shown.done();
    doubt.current = outcome === 'unknown';
    // Of the composer's words it is always said: on a phone the keyboard comes back, and the bar that shows them stays
    // hidden. The list shows a new time by itself, and nobody waits for an answer that was settled later.
    if (outcome !== 'done') toast(TOLD[outcome], { id: SCHEDULE_TOAST });
    else if (!known && shown.text !== undefined && shown.at !== undefined) toast(scheduledText(shown.at, serverNow()), { id: SCHEDULE_TOAST });
    else toast.dismiss(SCHEDULE_TOAST);
  }, [shown, settled]);

  return {
    covering: shown?.open === true,
    sent: () => {
      if (doubt.current) toast.dismiss(SCHEDULE_TOAST);
      doubt.current = false;
    },
    pick: (request) =>
      setShown({ ...request, key: ++keys.current, open: true, busy: false, hadFocus: document.activeElement !== document.body }),
    sheet: shown && (
      <Suspense fallback={null}>
        <ScheduleSheet
          key={shown.key}
          open={shown.open}
          initial={shown.initial}
          busy={shown.busy}
          onPick={(at) => void choose(shown, at)}
          onClose={() => setShown((s) => s && { ...s, open: false })}
          onClosed={() => {
            setShown(null);
            // What opened it can be gone with the words. Only for who had a focus: the field brings a phone's keyboard up.
            if (shown.hadFocus && document.activeElement === document.body) document.getElementById('composer')?.focus({ preventScroll: true });
          }}
        />
      </Suspense>
    ),
  };
}
