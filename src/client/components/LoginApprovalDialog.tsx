import { useCallback, useEffect, useRef, useState } from 'react';
import { useActivity, useNow } from '../activity';
import { deviceName } from '../lib/activity';
import { countdown } from '../lib/format';
import { useSession } from '../session';
import { useConfirm } from '../ui/confirm';
import { toast } from '../ui/toast';
import { serverNow } from '../clock';

interface Req {
  requestId: string;
  deviceLabel: string;
  expiresAt: number;
}

/** A request with less time left than this is not asked about (it would close before it could be read). */
const MIN_LEFT_MS = 2000;
/** อนุญาต ignores presses this long after the dialog comes on screen: a tap meant for the page under it, or a double tap. */
const APPROVE_DELAY_MS = 600;

/**
 * Another device asks to sign in (spec 6.2 D7): a GlassDialog alert from `useConfirm`, one request
 * at a time (several devices wait in the confirm queue). Focus starts on "ปฏิเสธ"; อนุญาต approves
 * (presses in its first APPROVE_DELAY_MS on screen are ignored), ปฏิเสธ or Escape denies. It closes by
 * itself, sending nothing, when the request expires (the server marks it expired) or is answered
 * elsewhere: from its row in the activity tab, or on another of my devices (the row's `activity.changed`).
 * Asked when the socket says so (`login.request`), and for a live request the activity list holds that
 * this device has not asked about yet: the socket's frame is lost while the app sleeps (iOS), and
 * the list is reloaded when it wakes.
 */
export function LoginApprovalDialog() {
  const { subscribe } = useSession();
  const confirm = useConfirm();
  const { items, decideLogin } = useActivity();
  /** Every request asked about in this session (asked once only). */
  const asked = useRef(new Set<string>());
  /** The questions still open or waiting, to close when the request ends elsewhere. */
  const open = useRef(new Map<string, AbortController>());

  const ask = useCallback(
    (req: Req) => {
      const left = req.expiresAt - serverNow();
      if (asked.current.has(req.requestId) || left < MIN_LEFT_MS) return;
      asked.current.add(req.requestId);
      const stop = new AbortController();
      open.current.set(req.requestId, stop);
      const expiry = setTimeout(() => stop.abort(), left);
      void confirm({
        title: `${req.deviceLabel} ขอเข้าบัญชีของคุณ`,
        body: <LoginCountdown expiresAt={req.expiresAt} />,
        confirmLabel: 'อนุญาต',
        cancelLabel: 'ปฏิเสธ',
        focus: 'cancel',
        signal: stop.signal,
        confirmDelay: APPROVE_DELAY_MS,
      }).then((answer) => {
        clearTimeout(expiry);
        if (open.current.get(req.requestId) === stop) open.current.delete(req.requestId);
        // Expired, answered elsewhere, or the app is leaving: nothing to send.
        if (stop.signal.aborted) return;
        if (!decideLogin(req.requestId, answer === true)) toast('เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง');
      });
    },
    [confirm, decideLogin],
  );

  useEffect(
    () =>
      subscribe((m) => {
        if (m.t === 'login.request') ask({ requestId: m.requestId, deviceLabel: m.deviceLabel, expiresAt: m.expiresAt });
      }),
    [subscribe, ask],
  );

  // The list: live requests not asked about yet are asked; an open question whose request was
  // answered (here from its row, or on another device) or expired closes.
  useEffect(() => {
    if (!items) return;
    const now = serverNow();
    for (const i of items) {
      if (i.kind !== 'login.request' || !i.refId) continue;
      if (i.resolution !== null) open.current.get(i.refId)?.abort();
      else if ((i.data.expiresAt ?? 0) > now) ask({ requestId: i.refId, deviceLabel: deviceName(i), expiresAt: i.data.expiresAt! });
    }
  }, [items, ask]);

  // Leaving (sign-out): close what is open without answering it. Mounted again (StrictMode, a dev
  // refresh), the list asks about those again.
  useEffect(() => {
    const questions = open.current;
    const once = asked.current;
    return () => {
      for (const [id, stop] of questions) {
        stop.abort();
        once.delete(id);
      }
      questions.clear();
    };
  }, []);

  return null;
}

/**
 * The dialog's body, ticking each second. Only the words are read (as the dialog's description);
 * the seconds are not a live region. A screen reader hears once, a minute before the end, that
 * time is running out, if the dialog opened with more than a minute left.
 */
function LoginCountdown({ expiresAt }: { expiresAt: number }) {
  const now = useNow(1000);
  const left = expiresAt - now;
  const [warn] = useState(() => expiresAt - serverNow() > 60_000);
  return (
    <>
      ถ้าไม่ใช่คุณ ให้กดปฏิเสธ <span className="whitespace-nowrap">คำขอนี้หมดอายุใน</span>{' '}
      <span className="whitespace-nowrap tabular-nums">{countdown(left)}</span>
      <span className="sr-only" aria-live="polite">
        {warn && left <= 60_000 && left > 0 ? 'เหลือเวลาอีก 1 นาที' : ''}
      </span>
    </>
  );
}
