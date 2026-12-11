import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PASSWORD_MAX_LENGTH } from '@/shared/limits';
import type { Me } from '@/shared/types';
import { api, ApiError } from '../api';
import { apiErrorText } from '../copy';

interface Props {
  onSignedIn(me: Me): void;
  onBack(): void;
}

interface PendingRequest {
  requestId: string;
  pollSecret: string;
  expiresAt: number;
}

const inputCls = 'rounded-md border border-neutral-300 px-3 py-2 text-base';
const primaryCls = 'rounded-md bg-black px-4 py-2 text-white disabled:opacity-40';
const secondaryCls = 'rounded-md border border-neutral-300 px-4 py-2 disabled:opacity-40';

export function HaveAccount({ onSignedIn, onBack }: Props) {
  const [username, setUsername] = useState('');
  const [mode, setMode] = useState<'choose' | 'password'>('choose');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<PendingRequest | null>(null);

  const name = username.trim();

  if (request) {
    return (
      <Waiting
        username={name}
        request={request}
        onSignedIn={onSignedIn}
        onCancel={() => {
          setRequest(null);
          setError(null);
        }}
      />
    );
  }

  async function loginWithPassword(e: FormEvent) {
    e.preventDefault();
    if (!name || !password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { user } = await api.loginPassword(name, password);
      onSignedIn(user);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'username หรือรหัสผ่านไม่ถูกต้อง' : apiErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function askApproval() {
    if (!name || busy) return;
    setBusy(true);
    setError(null);
    try {
      setRequest(await api.requestLogin(name));
    } catch (err) {
      setError(apiErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-xl font-semibold">มีบัญชีอยู่แล้ว</h1>
      <form onSubmit={loginWithPassword} className="flex flex-col gap-3">
        <label htmlFor="username" className="text-sm font-medium">
          username
        </label>
        <input
          id="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          className={inputCls}
        />
        {mode === 'password' && (
          <>
            <label htmlFor="password" className="text-sm font-medium">
              รหัสผ่าน
            </label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              maxLength={PASSWORD_MAX_LENGTH}
              autoComplete="current-password"
              autoFocus
              className={inputCls}
            />
            <button type="submit" disabled={!name || !password || busy} className={primaryCls}>
              เข้าสู่ระบบ
            </button>
          </>
        )}
        <p role="alert" className="min-h-5 text-sm text-red-600">
          {error}
        </p>
        {mode === 'choose' && (
          <>
            <button type="button" disabled={!name || busy} onClick={() => setMode('password')} className={primaryCls}>
              ใส่รหัสผ่าน
            </button>
            <button type="button" disabled={!name || busy} onClick={askApproval} className={secondaryCls}>
              ขออนุญาตจากเครื่องเดิม
            </button>
          </>
        )}
      </form>
      <button type="button" onClick={onBack} className="self-start text-sm underline">
        กลับ
      </button>
    </main>
  );
}

const POLL_MS = 2000;

function Waiting({
  username,
  request,
  onSignedIn,
  onCancel,
}: {
  username: string;
  request: PendingRequest;
  onSignedIn(me: Me): void;
  onCancel(): void;
}) {
  const [outcome, setOutcome] = useState<'waiting' | 'denied' | 'expired' | 'me_error'>('waiting');
  const [code, setCode] = useState('');
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const onSignedInRef = useRef(onSignedIn);
  onSignedInRef.current = onSignedIn;

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  /** After approval: read `me()`, retrying a few times; then show an error with a retry button. */
  async function finishSignIn() {
    setOutcome('waiting');
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { user } = await api.me();
        if (aliveRef.current) onSignedInRef.current(user);
        return;
      } catch {
        if (!aliveRef.current) return;
        if (attempt < 2) await new Promise((r) => setTimeout(r, 1000));
      }
    }
    if (aliveRef.current) setOutcome('me_error');
  }
  const finishRef = useRef(finishSignIn);
  finishRef.current = finishSignIn;

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finishSignInStable = () => finishRef.current();

    async function tick() {
      if (cancelled) return;
      if (Date.now() >= request.expiresAt) {
        setOutcome('expired');
        return;
      }
      try {
        const { status } = await api.pollLogin(request.requestId, request.pollSecret);
        if (cancelled) return;
        if (status === 'approved') {
          // The poll response set the session cookie and consumed the request:
          // never poll again, only retry `me()`.
          await finishSignInStable();
          return;
        }
        if (status === 'denied' || status === 'expired') {
          setOutcome(status);
          return;
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
          setOutcome('expired');
          return;
        }
        /* transient network error: keep polling */
      }
      if (!cancelled) timer = setTimeout(tick, POLL_MS);
    }

    timer = setTimeout(tick, POLL_MS);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [request]);

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed || codeBusy) return;
    setCodeBusy(true);
    setCodeError(null);
    try {
      const { user } = await api.loginCode(username, trimmed);
      onSignedIn(user);
    } catch (err) {
      const bad = err instanceof ApiError && (err.status === 401 || err.status === 400);
      setCodeError(bad ? 'โค้ดไม่ถูกต้องหรือหมดอายุ' : apiErrorText(err));
    } finally {
      setCodeBusy(false);
    }
  }

  const message =
    outcome === 'waiting'
      ? 'รอเครื่องเดิมอนุญาต…'
      : outcome === 'denied'
        ? 'เครื่องเดิมปฏิเสธคำขอ'
        : outcome === 'me_error'
          ? 'อนุญาตแล้ว แต่เข้าสู่ระบบไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง'
          : 'คำขอหมดเวลา ลองขออนุญาตใหม่';

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-xl font-semibold">{username}</h1>
      <p role="status">{message}</p>
      {outcome === 'me_error' && (
        <button type="button" onClick={() => void finishSignIn()} className={primaryCls}>
          ลองอีกครั้ง
        </button>
      )}
      <form onSubmit={submitCode} className="flex flex-col gap-3">
        <label htmlFor="admin-code" className="text-sm font-medium">
          โค้ดจาก admin
        </label>
        <input
          id="admin-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect="off"
          className={inputCls}
        />
        <p role="alert" className="min-h-5 text-sm text-red-600">
          {codeError}
        </p>
        <button type="submit" disabled={!code.trim() || codeBusy} className={secondaryCls}>
          ใช้โค้ด
        </button>
      </form>
      <button type="button" onClick={onCancel} className="self-start text-sm underline">
        กลับ
      </button>
    </main>
  );
}
