import { useState, type FormEvent } from 'react';
import { Copy } from 'lucide-react';
import { validateProfileName } from '@/shared/names';
import type { Me } from '@/shared/types';
import { api } from '../api';
import { apiErrorText, nameErrorText } from '../copy';

interface Props {
  onSignedIn(me: Me): void;
  onHaveAccount(): void;
}

export function Start({ onSignedIn, onHaveAccount }: Props) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [created, setCreated] = useState<Me | null>(null);

  if (created) return <Created me={created} onContinue={() => onSignedIn(created)} />;

  const check = validateProfileName(name);
  const nameError = name.length > 0 && !check.ok ? nameErrorText[check.error] : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!check.ok || busy) return;
    setBusy(true);
    setServerError(null);
    try {
      const { user } = await api.signup(check.value);
      setCreated(user);
    } catch (err) {
      setServerError(apiErrorText(err, { not_english: nameErrorText.not_english }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">Null[Chat]</h1>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <label htmlFor="profile-name" className="text-sm font-medium">
          ชื่อโปรไฟล์
        </label>
        <input
          id="profile-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          autoCapitalize="words"
          aria-invalid={nameError !== null}
          aria-describedby="profile-name-error"
          className="rounded-md border border-neutral-300 px-3 py-2 text-base"
        />
        <p id="profile-name-error" role="alert" className="min-h-5 text-sm text-red-600">
          {nameError ?? serverError}
        </p>
        <button
          type="submit"
          disabled={!check.ok || busy}
          className="rounded-md bg-black px-4 py-2 text-white disabled:opacity-40"
        >
          สมัคร
        </button>
      </form>
      <button type="button" onClick={onHaveAccount} className="self-start text-sm underline">
        มีบัญชีอยู่แล้ว
      </button>
    </main>
  );
}

function Created({ me, onContinue }: { me: Me; onContinue(): void }) {
  const [note, setNote] = useState<string | null>(null);

  async function copy() {
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(me.username);
      setNote('คัดลอกแล้ว');
    } catch {
      setNote('คัดลอกไม่ได้ กดค้างที่ username เพื่อคัดลอกเอง');
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
      <p
        data-testid="new-username"
        className="select-all break-all text-4xl font-bold"
      >
        {me.username}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={copy}
          aria-label="คัดลอก username"
          className="rounded-md border border-neutral-300 p-2"
        >
          <Copy size={18} aria-hidden="true" />
        </button>
        <span role="status" className="text-sm text-neutral-600">
          {note}
        </span>
      </div>
      <p>ต้องใช้ username นี้ตอนเข้าจากเครื่องอื่น</p>
      <p>ตั้งรหัสผ่านไว้ เผื่อเครื่องหายจะได้กลับเข้ามาได้</p>
      <button type="button" onClick={onContinue} className="rounded-md bg-black px-4 py-2 text-white">
        เข้าใช้งาน
      </button>
    </main>
  );
}
