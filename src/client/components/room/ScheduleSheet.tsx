import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { SCHEDULE_MAX_MS, SCHEDULE_MIN_MS } from '@/shared/limits';
import { serverNow } from '../../clock';
import { fromInput, quickTimes, timeAllowed, timeLabel, toInput } from '../../lib/schedule';
import { useNav } from '../../nav/NavProvider';
import { BottomSheet } from '../../ui/BottomSheet';
import { Button } from '../../ui/Button';
import { ListGroup } from '../../ui/ListGroup';
import { ListRow } from '../../ui/ListRow';
import { TextField } from '../../ui/TextField';

const BAD_TIME = 'เลือกเวลาที่ยังไม่ถึง และไม่เกิน 1 ปี';

/** Where the field starts when no time was set before: the first whole hour that is an hour away or more. */
function firstChoice(now: number): number {
  const d = new Date(now + 3_600_000);
  if (d.getMinutes() > 0) d.setHours(d.getHours() + 1);
  return d.setMinutes(0, 0, 0);
}

/**
 * Picks when a message goes out (send options spec 3): a quick time takes one tap, any other the device's own
 * date and time picker. What comes of the choice is the asker's (useScheduleSheet).
 */
export default function ScheduleSheet({
  open,
  initial,
  busy,
  onPick,
  onClose,
  onClosed,
}: {
  open: boolean;
  /** The time set before, for the field to start at. */
  initial?: number;
  /** A choice waits for its answer: it can be neither changed nor left. */
  busy: boolean;
  onPick(at: number): void;
  onClose(): void;
  /** It is off the screen. */
  onClosed(): void;
}): ReactNode {
  const nav = useNav();
  const latest = useRef({ busy, onClose });
  useLayoutEffect(() => {
    latest.current = { busy, onClose };
  });
  // Back closes the sheet, never the room under it.
  useEffect(() => nav.interceptBack?.(() => void (!latest.current.busy && latest.current.onClose())), []);

  // What a row shows is what a press on it takes, so the rows keep up with the clock; at once after the page slept.
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const tick = () => setNow(serverNow());
    const timer = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  const [openedAt] = useState(now);
  const [own, setOwn] = useState(() => toInput(initial ?? firstChoice(openedAt)));
  const [bad, setBad] = useState(false);
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const at = fromInput(own);
    if (at !== null && timeAllowed(at, serverNow())) onPick(at);
    else setBad(true);
  }

  const body = useRef<HTMLDivElement>(null);
  return (
    // The focus comes from the composer, so on ✕ it would show its ring to a finger as well: it starts before the rows.
    <BottomSheet open={open} busy={busy} title="ตั้งเวลาส่ง" onClose={onClose} onClosed={onClosed} initialFocus={() => body.current}>
      <div ref={body} tabIndex={-1} aria-busy={busy || undefined} className="flex flex-col gap-[24px] outline-none">
        <ListGroup className={`px-0! ${busy ? 'opacity-60' : ''}`}>
          {quickTimes(now).map((q) => (
            <li key={q.key}>
              <ListRow title={q.label} trailing={timeLabel(q.at, now)} onClick={() => onPick(q.at)} />
            </li>
          ))}
        </ListGroup>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-[16px]">
          <TextField
            id="schedule-at"
            label="เลือกวันเวลาเอง"
            type="datetime-local"
            value={own}
            min={toInput(openedAt + SCHEDULE_MIN_MS)}
            max={toInput(openedAt + SCHEDULE_MAX_MS)}
            onChange={(v) => {
              setOwn(v);
              setBad(false);
            }}
            error={bad && BAD_TIME}
            // At least 16 px, or iOS zooms the page; no more than 24, or the minutes are cut off at a large text size
            // (F16). The browser's own calendar mark follows the theme.
            style={{ fontSize: 'clamp(16px, 1rem, 24px)', colorScheme: 'light dark' }}
            // iOS draws the field as a control of its own, with its words in the middle.
            className="[&_input]:appearance-none [&_input::-webkit-date-and-time-value]:text-left"
          />
          {/* Not `disabled`: it would lose the focus, and an answer can send the reader back to it. */}
          <Button type="submit" full label="ตั้งเวลาส่ง" aria-disabled={busy || undefined} />
        </form>
      </div>
    </BottomSheet>
  );
}
