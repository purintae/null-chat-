import { Eye, EyeOff } from 'lucide-react';
import { useRef, useState, type FormEvent, type RefObject } from 'react';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@/shared/limits';
import { api } from '../api';
import { apiErrorText } from '../copy';
import { useSession } from '../session';
import { BottomSheet } from '../ui/BottomSheet';
import { Button } from '../ui/Button';
import { Phrases } from '../ui/Phrases';
import { TextField } from '../ui/TextField';

export const TOO_SHORT = `รหัสผ่านต้องยาวอย่างน้อย ${PASSWORD_MIN_LENGTH} ตัวอักษร`;

/**
 * "ตั้งรหัสผ่าน" as a bottom sheet over the "ได้ username" screen (Figma แผน 3), so setting one never
 * leaves that screen. Only setting: no "ออกจากระบบเครื่องอื่นทั้งหมด" (a new account has one device)
 * and no way to change it here (that is เพิ่มเติม > รหัสผ่าน). One field with show/hide; the length
 * is checked on submit and any error sits under the field, the typed password kept for a retry.
 * While the save is in flight the sheet cannot be closed. Saved: `onDone` (the caller closes it),
 * Me says so at once (`passwordSet`), and Me is re-read quietly in the background.
 */
export function SetPasswordSheet({ open, onClose, onDone, finalFocus }: { open: boolean; onClose(): void; onDone(): void; finalFocus?: () => HTMLElement | null | undefined }) {
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <BottomSheet open={open} onClose={onClose} title="ตั้งรหัสผ่าน" busy={busy} initialFocus={() => input.current} finalFocus={finalFocus}>
      {/* Its own component, so each opening starts empty. */}
      <SetPasswordForm input={input} setBusy={setBusy} onDone={onDone} />
    </BottomSheet>
  );
}

export function SetPasswordForm({ input, setBusy, onDone }: { input: RefObject<HTMLInputElement | null>; setBusy(busy: boolean): void; onDone(): void }) {
  const { me, passwordSet, refreshMe } = useSession();
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  async function save() {
    if (busy.current) return;
    if (password.length < PASSWORD_MIN_LENGTH) {
      setError(TOO_SHORT);
      return;
    }
    busy.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.setPassword(password, false);
    } catch (err) {
      setError(apiErrorText(err, { too_short: TOO_SHORT }));
      busy.current = false;
      setBusy(false);
      return;
    }
    passwordSet();
    // Best effort: Me already says so, and a failure here changes nothing on screen.
    void refreshMe().catch(() => {});
    busy.current = false;
    setBusy(false);
    onDone();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-[16px]">
      <p className="-mt-[8px] text-secondary text-sub">
        <Phrases text="ใช้คู่กับ username เพื่อเข้าบัญชีนี้จากเครื่องอื่น หรือตอนเครื่องหาย" />
      </p>
      {/* For password managers: the account this password belongs to. */}
      <input type="text" name="username" autoComplete="username" value={me.username} readOnly hidden />
      <TextField
        ref={input}
        id="set-password"
        label="รหัสผ่าน"
        type={shown ? 'text' : 'password'}
        value={password}
        onChange={(v) => {
          setPassword(v);
          setError(null);
        }}
        error={error}
        // The error takes the hint's place (Figma: one line under the field).
        hint={error ? undefined : `อย่างน้อย ${PASSWORD_MIN_LENGTH} ตัวอักษร`}
        maxLength={PASSWORD_MAX_LENGTH}
        autoComplete="new-password"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="done"
        action={
          <Button kind="ghost" iconOnly icon={shown ? EyeOff : Eye} label={shown ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'} onClick={() => setShown((s) => !s)} />
        }
      />
      <Button
        type="submit"
        full
        label="ตั้งรหัสผ่าน"
        // A press also submits the form; handled here so the button holds its pending look.
        onClick={(event) => {
          event.preventDefault();
          return save();
        }}
      />
    </form>
  );
}
