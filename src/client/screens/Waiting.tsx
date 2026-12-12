import { ChevronDown, Smartphone } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { deviceLabelFromUa } from '@/shared/device';
import type { Me } from '@/shared/types';
import { api, ApiError } from '../api';
import { apiErrorText } from '../copy';
import { countdown } from '../lib/format';
import { countdownAnnouncement, readSignin, SIGNIN_FAILED as FAILED, waitPhase, writeSignin, type PendingLogin, type WaitPhase } from '../lib/signin';
import { safeStorage } from '../lib/storage';
import { AuthScreen } from '../ui/AuthScreen';
import { Button, FOCUS_RING } from '../ui/Button';
import { Phrases } from '../ui/Phrases';
import { TextField } from '../ui/TextField';
import { failedToast, toast } from '../ui/toast';
import { serverNow } from '../clock';

const POLL_MS = 2000;
const CODE_FIELD = 'admin-code';

/** What the screen says in each state: the title, the line under it, and (for a screen reader) the change. */
const WORDS: Record<WaitPhase, { title: string; body: string }> = {
  waiting: { title: 'รอเครื่องเดิมอนุญาต', body: 'เปิด Null[Chat] บนเครื่องที่ใช้อยู่ แล้วกด "อนุญาต"' },
  approved: { title: 'อนุญาตแล้ว', body: 'กำลังเข้าใช้งาน…' },
  denied: { title: 'เครื่องเดิมปฏิเสธคำขอ', body: 'ถ้าเป็นคุณเอง ขอใหม่ แล้วกด "อนุญาต" บนเครื่องที่ใช้อยู่' },
  expired: { title: 'คำขอหมดเวลาแล้ว', body: 'ขอใหม่ แล้วกด "อนุญาต" บนเครื่องที่ใช้อยู่ภายใน 5 นาที' },
  signInFailed: { title: 'อนุญาตแล้ว', body: 'แต่เข้าใช้งานไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง' },
};

/**
 * Waiting for the device in use to approve (spec 6.2 step 2, Figma D6), `/signin/wait`. The request
 * comes from the tab's storage (`readSignin`), so a reload keeps waiting on it; with none it goes
 * back to "มีบัญชีอยู่แล้ว". Shows this device's name as the other device will see it, and the time
 * left from `expiresAt`, large, each second (a screen reader hears it only at a few marks). Polls as
 * before; denied or expired offers "ขอใหม่". "ไม่เหลือเครื่องไหนแล้ว? ใช้โค้ดจาก admin" opens the
 * admin-code field. "ยกเลิก" goes back (the request then just runs out on the server).
 */
export function Waiting({ onSignedIn, onCancel }: { onSignedIn(me: Me): void; onCancel(): void }) {
  const [saved] = useState(() => readSignin(safeStorage('session')));
  const { username } = saved;
  const [request, setRequest] = useState<PendingLogin | null>(saved.request);
  const [phase, setPhase] = useState<WaitPhase>('waiting');
  const [now, setNow] = useState(() => serverNow());
  const [device] = useState(() => deviceLabelFromUa(navigator.userAgent));
  const onSignedInRef = useRef(onSignedIn);
  onSignedInRef.current = onSignedIn;

  // Nothing to wait for (opened as a URL, or storage refused): back to "มีบัญชีอยู่แล้ว".
  const missing = request === null || username === '';
  useEffect(() => {
    if (missing) onCancel();
  }, [missing, onCancel]);

  const shown = request ? waitPhase(phase, request.expiresAt, now) : phase;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** After approval: read `me()`, retrying a few times; then an error with a retry. */
  async function finishSignIn() {
    setPhase('approved');
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { user } = await api.me();
        if (alive.current) onSignedInRef.current(user);
        return;
      } catch {
        if (!alive.current) return;
        if (attempt < 2) await new Promise((r) => setTimeout(r, 1000));
      }
    }
    if (alive.current) setPhase('signInFailed');
  }
  const finishRef = useRef(finishSignIn);
  finishRef.current = finishSignIn;

  // The clock, each second while waiting.
  const ticking = shown === 'waiting' && request !== null;
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);

  // Denied or run out: nothing left to wait on, so the stored request and its poll secret go (the
  // username stays for "ขอใหม่" and for "มีบัญชีอยู่แล้ว").
  const over = shown === 'denied' || shown === 'expired';
  useEffect(() => {
    if (over) writeSignin(safeStorage('session'), { username, request: null });
  }, [over, username]);

  // The poll, as before: every 2 s until an answer; never again once approved (that answer set the
  // session cookie and used the request up).
  useEffect(() => {
    if (!request || phase !== 'waiting') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function tick() {
      if (cancelled || !request) return;
      if (serverNow() >= request.expiresAt) {
        setPhase('expired');
        return;
      }
      try {
        const { status } = await api.pollLogin(request.requestId, request.pollSecret);
        if (cancelled) return;
        if (status === 'approved') return void (await finishRef.current());
        if (status === 'denied' || status === 'expired') return setPhase(status);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 404 || err.status === 410)) return setPhase('expired');
        /* a network hiccup: keep polling */
      }
      if (!cancelled) timer = setTimeout(tick, POLL_MS);
    }
    timer = setTimeout(tick, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [request, phase]);

  const asking = useRef(false);
  async function askAgain() {
    if (asking.current) return;
    asking.current = true;
    try {
      const next = await api.requestLogin(username);
      toast.dismiss(FAILED);
      writeSignin(safeStorage('session'), { username, request: next });
      setNow(serverNow());
      setRequest(next);
      setPhase('waiting');
    } catch (err) {
      failedToast(err, FAILED, () => void askAgain());
    } finally {
      asking.current = false;
    }
  }

  if (missing) return null;
  const words = WORDS[shown];
  const msLeft = request.expiresAt - now;
  // One polite region: the clock's marks while waiting, the new state when it changes.
  const spoken = shown === 'waiting' ? countdownAnnouncement(msLeft) : `${words.title} ${words.body}`;

  return (
    <AuthScreen
      footer={
        <>
          <AdminCode username={username} onSignedIn={onSignedIn} />
          <div className="mt-[12px]">
            <Button
              kind="secondary"
              full
              label="ยกเลิก"
              onClick={() => {
                // Back on "มีบัญชีอยู่แล้ว" the username stays; the request is dropped.
                writeSignin(safeStorage('session'), { username, request: null });
                onCancel();
              }}
            />
          </div>
        </>
      }
    >
      <div className="flex flex-col items-center pt-[32px] text-center">
        <Smartphone aria-hidden strokeWidth={1.5} className="size-[40px] text-sub" />
        <p className="mt-[8px] text-secondary text-sub [overflow-wrap:anywhere]">{username}</p>
        <h1 className="mt-[4px] text-title font-bold text-ink">{words.title}</h1>
        <p className="mt-[8px] text-secondary text-sub">
          <Phrases text={words.body} />
        </p>
        <p className="mt-[12px] rounded-full bg-chip px-[12px] py-[6px] text-caption text-ink">เครื่องนี้: {device}</p>

        {shown === 'waiting' && (
          <>
            <p role="timer" className="mt-[24px] text-display font-bold text-ink tabular-nums">
              <span className="sr-only">เหลือเวลา </span>
              {countdown(msLeft)}
            </p>
            <p className="mt-[8px] text-caption text-sub">
              <Phrases text="คำขอหมดอายุเมื่อครบเวลา แล้วขอใหม่ได้" />
            </p>
          </>
        )}
        {(shown === 'denied' || shown === 'expired') && (
          <div className="mt-[24px]">
            <Button label="ขอใหม่" onClick={askAgain} />
          </div>
        )}
        {shown === 'signInFailed' && (
          <div className="mt-[24px]">
            <Button label="ลองอีกครั้ง" onClick={() => finishSignIn()} />
          </div>
        )}
        <p aria-live="polite" className="sr-only">
          {spoken}
        </p>
      </div>
    </AuthScreen>
  );
}

/**
 * The last way in when no device is left (spec v1 7.1): a one-time code from an admin. Folded away
 * under its question (D6); open, it shows the field and "ใช้โค้ด" in one 48 px row.
 */
function AdminCode({ username, onSignedIn }: { username: string; onSignedIn(me: Me): void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const panelId = useId();

  async function submit() {
    const trimmed = code.trim();
    if (!trimmed) {
      setError('ใส่โค้ดที่ได้จาก admin');
      return;
    }
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      const { user } = await api.loginCode(username, trimmed);
      onSignedIn(user);
    } catch (err) {
      const bad = err instanceof ApiError && (err.status === 401 || err.status === 400);
      setError(bad ? 'โค้ดไม่ถูกต้องหรือหมดอายุ' : apiErrorText(err));
    } finally {
      busy.current = false;
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void submit();
  }

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          if (open) return setOpen(false);
          // Opening is for typing the code: the field takes focus within the same tap (so iOS shows the
          // keyboard), which needs it on screen first.
          flushSync(() => setOpen(true));
          document.getElementById(CODE_FIELD)?.focus();
        }}
        className={`flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-[6px] rounded-full px-[16px] text-secondary text-ink hover:bg-chip active:bg-chip ${FOCUS_RING}`}
      >
        <Phrases text="ไม่เหลือเครื่องไหนแล้ว? ใช้โค้ดจาก admin" />
        <ChevronDown aria-hidden className={`size-[18px] shrink-0 text-sub transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
      </button>
      <form id={panelId} hidden={!open} onSubmit={onSubmit} noValidate className="pt-[8px]">
        <TextField
          id={CODE_FIELD}
          label="โค้ดจาก admin"
          value={code}
          onChange={(v) => {
            setCode(v);
            setError(null);
          }}
          error={error}
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          action={
            <Button
              type="submit"
              kind="secondary"
              label="ใช้โค้ด"
              onClick={(event) => {
                event.preventDefault();
                return submit();
              }}
            />
          }
        />
      </form>
    </div>
  );
}
