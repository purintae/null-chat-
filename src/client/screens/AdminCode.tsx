import { ChevronDown } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import type { Me } from '@/shared/types';
import { api, ApiError } from '../api';
import { apiErrorText } from '../copy';
import { SIGNIN_FAILED as FAILED } from '../lib/signin';
import { Button, FOCUS_RING } from '../ui/Button';
import { Phrases } from '../ui/Phrases';
import { TextField } from '../ui/TextField';
import { toast } from '../ui/toast';

/** The code field's id: "มีบัญชีอยู่แล้ว" sends Enter from its username field here while the fold is open. */
export const ADMIN_CODE_FIELD = 'admin-code';

/**
 * The last way in when no device is left (spec v1 7.1): a one-time code from an admin. Folded away
 * under its question (D6); open, it shows the field and "ใช้โค้ด" in one 48 px row. On the waiting
 * screen and, since F13, under the two ways of "มีบัญชีอยู่แล้ว", where the username is the one
 * typed above: `username` gives it, or null after the caller has shown why there is none to send.
 * An empty code is checked first (the person is in that field), then the username. `onToggle` hears
 * the fold open and close.
 */
export function AdminCode({
  username,
  onSignedIn,
  onToggle,
}: {
  username: () => string | null;
  onSignedIn(me: Me): void;
  onToggle?: (open: boolean) => void;
}) {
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
    setError(null);
    const u = username();
    if (u === null) return;
    busy.current = true;
    try {
      const { user } = await api.loginCode(u, trimmed);
      // A failed ask or password toast from this screen would follow into the app.
      toast.dismiss(FAILED);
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
          if (open) {
            setOpen(false);
            return onToggle?.(false);
          }
          // Opening is for typing the code: the field takes focus within the same tap (so iOS shows the
          // keyboard), which needs it on screen first.
          flushSync(() => setOpen(true));
          onToggle?.(true);
          document.getElementById(ADMIN_CODE_FIELD)?.focus();
        }}
        className={`flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-[6px] rounded-full px-[16px] text-secondary text-ink hover:bg-chip active:bg-chip ${FOCUS_RING}`}
      >
        {/* One flex item: a narrow screen breaks the words between phrases, never inside one; the
            no-break space keeps "ใช้โค้ดจาก admin" as one phrase. */}
        <span className="min-w-0">
          <Phrases text={'ไม่เหลือเครื่องไหนแล้ว? ใช้โค้ดจาก admin'} />
        </span>
        <ChevronDown aria-hidden className={`size-[18px] shrink-0 text-sub transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
      </button>
      <form id={panelId} hidden={!open} onSubmit={onSubmit} noValidate className="pt-[8px]">
        <TextField
          id={ADMIN_CODE_FIELD}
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
