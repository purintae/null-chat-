import { useRef, useState, type FormEvent } from 'react';
import { validateProfileName } from '@/shared/names';
import type { Me } from '@/shared/types';
import { api, ApiError } from '../api';
import { nameErrorText } from '../copy';
import { usernamePreview } from '../lib/format';
import { AuthScreen } from '../ui/AuthScreen';
import { Button } from '../ui/Button';
import { Phrases } from '../ui/Phrases';
import { TextField } from '../ui/TextField';
import { failedToast, toast } from '../ui/toast';

const NAME_HINT = 'ใช้ตัวอักษรภาษาอังกฤษ เพื่อนจะเห็นชื่อนี้';
/** Under "ใช้ได้เฉพาะตัวอักษรภาษาอังกฤษ" (D3): only the name is English-only. */
const THAI_STILL_OK = 'ข้อความแชทยังพิมพ์ภาษาไทยได้ตามปกติ';
/** The toast of a failed sign-up: one at a time, gone on success or once the name changes. */
const FAILED = 'signup-failed';

/**
 * Sign-up (spec 6.1 step 2, Figma D2/D3): the temporary wordmark, the profile name checked as it is
 * typed (spec v1 7.1) with the username it will give, "สมัคร" (disabled until the name passes) and
 * "มีบัญชีอยู่แล้ว". Opened from a friend's `/add/` link, it says the request will go out by itself.
 * A failed sign-up is a toast with a retry (spec 12); only the name's own error sits by the field.
 */
export function Start({ addUsername, onSignedUp, onHaveAccount }: { addUsername: string | null; onSignedUp(me: Me): void; onHaveAccount(): void }) {
  const [name, setName] = useState('');
  const [serverNameError, setServerNameError] = useState(false);
  const busy = useRef(false);

  const check = validateProfileName(name);
  const error = name.length > 0 && !check.ok ? check.error : serverNameError ? 'not_english' : null;
  const preview = usernamePreview(name);

  async function signUp() {
    if (!check.ok || busy.current) return;
    busy.current = true;
    try {
      const { user } = await api.signup(check.value);
      toast.dismiss(FAILED);
      onSignedUp(user);
    } catch (err) {
      // The server checks the name with the same rules; a refusal there shows by the field too.
      if (err instanceof ApiError && err.error === 'not_english') setServerNameError(true);
      else failedToast(err, FAILED, () => void signUp());
    } finally {
      busy.current = false;
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void signUp();
  }

  return (
    <AuthScreen
      footer={
        <>
          <Button
            type="submit"
            form="signup"
            full
            label="สมัคร"
            disabled={!check.ok}
            // A press also submits the form; handled here so the button holds its pending look.
            onClick={(event) => {
              event.preventDefault();
              return signUp();
            }}
          />
          <div className="mt-[8px]">
            <Button kind="ghost" full label="มีบัญชีอยู่แล้ว" onClick={onHaveAccount} />
          </div>
        </>
      }
    >
      <h1 className="text-title-xl font-bold text-ink">Null[Chat]</h1>
      <form id="signup" onSubmit={onSubmit} noValidate className="mt-[32px]">
        <TextField
          id="profile-name"
          label="ชื่อโปรไฟล์"
          value={name}
          onChange={(v) => {
            setName(v);
            setServerNameError(false);
            // Its "ลองใหม่" would sign up the name as it was (and a username is for good).
            toast.dismiss(FAILED);
          }}
          error={error && nameErrorText[error]}
          hint={
            error === 'not_english' ? (
              THAI_STILL_OK
            ) : (
              <>
                <span className="block">{NAME_HINT}</span>
                {preview && (
                  <span className="mt-[8px] block">
                    username ของคุณ: <b className="font-bold text-ink">{preview}</b> (ระบบเติม 6 ตัวท้ายให้)
                  </span>
                )}
              </>
            )
          }
          autoComplete="off"
          autoCapitalize="words"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
        />
      </form>
      {addUsername && (
        <p className="mt-[16px] text-secondary text-sub">
          <Phrases text="สมัครเสร็จแล้ว ระบบจะส่งคำขอเป็นเพื่อนถึง" /> <span className="whitespace-nowrap text-ink">{addUsername}</span> ให้เอง
        </p>
      )}
    </AuthScreen>
  );
}
