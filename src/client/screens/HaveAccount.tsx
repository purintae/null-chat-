import { Eye, EyeOff, KeyRound, LogIn, Smartphone, SquarePlus } from 'lucide-react';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { PASSWORD_MAX_LENGTH } from '@/shared/limits';
import type { Me } from '@/shared/types';
import { api, ApiError } from '../api';
import { apiErrorText } from '../copy';
import {
  readSignin,
  SIGNIN_FAILED as FAILED,
  signinButtons,
  signinUsername,
  signinWayAfter,
  writeSignin,
  type SigninAction,
  type SigninWay,
} from '../lib/signin';
import { safeStorage } from '../lib/storage';
import { AuthScreen } from '../ui/AuthScreen';
import { Button } from '../ui/Button';
import { Phrases } from '../ui/Phrases';
import { TextField } from '../ui/TextField';
import { failedToast, toast } from '../ui/toast';
import { NavBar } from '../ui/TopBar';
import { ADMIN_CODE_FIELD, AdminCode } from './AdminCode';

/** The field's only username error: its shape (never whether it exists). The example stays on one line. */
const FORMAT_ERROR = (
  <>
    ใส่ username เต็ม ๆ เช่น <span className="whitespace-nowrap">jean-k3x9pq</span>
  </>
);
const WRONG_PASSWORD = 'username หรือรหัสผ่านไม่ถูกต้อง';
const USERNAME_FIELD = 'signin-username';
const PASSWORD_FIELD = 'signin-password';

/**
 * "มีบัญชีอยู่แล้ว" (spec 6.2 step 1, Figma D5): the username (any case, @username or a pasted link),
 * then the two ways in, which swap back and forth (`signinButtons`): ask the device in use (it pops
 * up a question there; the waiting screen follows) or the password. Under them, whichever is open,
 * the waiting screen's "ไม่เหลือเครื่องไหนแล้ว? ใช้โค้ดจาก admin" (F13), so someone with no device and
 * no password left gets in with an admin code without asking a device first; a username that is not
 * a full one gets the field's error and the focus, and while it is open Enter in the username field
 * goes on to the code (sends it, or moves to its field), never asking a device. Every username gets the same answers, so nobody
 * can probe which exist. The install guide is a tap away in iPhone Safari. The username is kept for
 * the tab (`readSignin`), so it is still filled in coming back from waiting.
 */
export function HaveAccount({
  onBack,
  onSignedIn,
  onWait,
  onInstallGuide,
}: {
  onBack(): void;
  onSignedIn(me: Me): void;
  /** The request is stored (`writeSignin`); open the waiting screen. */
  onWait(): void;
  onInstallGuide?: () => void;
}) {
  const [input, setInput] = useState(() => readSignin(safeStorage('session')).username);
  const [way, setWay] = useState<SigninWay>('choose');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [usernameError, setUsernameError] = useState<ReactNode>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const busy = useRef(false);
  const codeOpen = useRef(false);

  /** The username to use, or null after showing why not. */
  function username(): string | null {
    const u = signinUsername(input);
    if (u === null) setUsernameError(FORMAT_ERROR);
    return u;
  }

  /** The admin code's username: as the ways', and the field takes focus when there is none to send. */
  function codeUsername(): string | null {
    const u = username();
    if (u === null) document.getElementById(USERNAME_FIELD)?.focus();
    return u;
  }

  async function askDevice() {
    const u = username();
    if (u === null || busy.current) return;
    busy.current = true;
    try {
      const request = await api.requestLogin(u);
      // An earlier failure's toast would follow onto the next screen.
      toast.dismiss(FAILED);
      writeSignin(safeStorage('session'), { username: u, request });
      onWait();
    } catch (err) {
      failedToast(err, FAILED, () => void askDevice());
    } finally {
      busy.current = false;
    }
  }

  async function submitPassword() {
    const u = username();
    if (u === null || busy.current) return;
    // Enter in the username field: the password is next.
    if (!password) return document.getElementById(PASSWORD_FIELD)?.focus();
    busy.current = true;
    try {
      const { user } = await api.loginPassword(u, password);
      toast.dismiss(FAILED);
      onSignedIn(user);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setPasswordError(WRONG_PASSWORD);
      else if (err instanceof ApiError && err.status === 429) setPasswordError(apiErrorText(err));
      else failedToast(err, FAILED, () => void submitPassword());
    } finally {
      busy.current = false;
    }
  }

  function run(action: SigninAction): Promise<void> | void {
    setWay((w) => signinWayAfter(w, action));
    if (action === 'askDevice') return askDevice();
    if (action === 'submitPassword') return submitPassword();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void run(signinButtons(way).primary);
  }

  /** Send the code that is typed, or move on to its field. */
  function goToCode() {
    const field = document.getElementById(ADMIN_CODE_FIELD) as HTMLInputElement | null;
    if (field?.value.trim()) field.form?.requestSubmit();
    else field?.focus();
  }

  const { primary, secondary } = signinButtons(way);
  const empty = input.trim() === '';
  // Opening the password field needs no username yet; the two that send need what they send.
  const blocked = (a: SigninAction) => (a === 'showPassword' ? false : empty || (a === 'submitPassword' && password === ''));

  return (
    <AuthScreen
      bar={<NavBar onBack={onBack} title="มีบัญชีอยู่แล้ว" />}
      footer={onInstallGuide && <Button kind="ghost" full icon={SquarePlus} label="วิธีติดตั้งแอปบนหน้าจอโฮม" onClick={onInstallGuide} />}
    >
      <form onSubmit={onSubmit} noValidate>
        <TextField
          id={USERNAME_FIELD}
          label="username"
          value={input}
          onChange={(v) => {
            setInput(v);
            setUsernameError(null);
            // A failure toast's "ลองใหม่" would send what was typed before.
            toast.dismiss(FAILED);
          }}
          error={usernameError}
          hint="ใส่ username ที่ได้ตอนสมัคร พิมพ์ตัวเล็กหรือตัวใหญ่ก็ได้"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint={way === 'password' ? 'next' : 'go'}
          onKeyDown={(event) => {
            // With the admin code open, Enter here is for the code (F13): after its username error the
            // person fixes the username and goes on, and asking a device would drop the typed code.
            // Stopped at the key, because Enter otherwise clicks the main way's button.
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || !codeOpen.current) return;
            event.preventDefault();
            goToCode();
          }}
        />

        <h2 className="mt-[24px] text-caption font-bold text-sub">เข้าด้วยวิธีไหน</h2>
        {way === 'password' && (
          <TextField
            id={PASSWORD_FIELD}
            className="mt-[8px]"
            label="รหัสผ่าน"
            hideLabel
            placeholder="รหัสผ่าน"
            type={shown ? 'text' : 'password'}
            value={password}
            onChange={(v) => {
              setPassword(v);
              setPasswordError(null);
              toast.dismiss(FAILED);
            }}
            error={passwordError}
            maxLength={PASSWORD_MAX_LENGTH}
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            autoFocus
            action={
              <Button kind="ghost" iconOnly icon={shown ? EyeOff : Eye} label={shown ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'} onClick={() => setShown((s) => !s)} />
            }
          />
        )}
        {/* Keyed by what they do: a button that changes job is a new button (its pending state included). */}
        <Way key={primary} action={primary} kind="primary" disabled={blocked(primary)} run={run} />
        <Way key={secondary} action={secondary} kind="secondary" disabled={blocked(secondary)} run={run} />
      </form>
      {/* Its own form (forms do not nest), 12 px under the last way as the ways are apart. */}
      <div className="mt-[12px]">
        <AdminCode
          username={codeUsername}
          onSignedIn={onSignedIn}
          onToggle={(open) => {
            codeOpen.current = open;
          }}
        />
      </div>
    </AuthScreen>
  );
}

const WAYS: Record<SigninAction, { label: string; icon: typeof Smartphone; note?: string }> = {
  askDevice: { label: 'ขออนุญาตจากเครื่องที่ใช้อยู่', icon: Smartphone, note: 'เครื่องที่ login อยู่จะเด้งให้กดอนุญาต ภายใน 5 นาที' },
  showPassword: { label: 'ใส่รหัสผ่าน', icon: KeyRound, note: 'ใช้ได้ถ้าเคยตั้งรหัสผ่านไว้' },
  submitPassword: { label: 'เข้าสู่ระบบ', icon: LogIn },
};

/** One way in: its button (full width, 48) and what it does, under it. */
function Way({ action, kind, disabled, run }: { action: SigninAction; kind: 'primary' | 'secondary'; disabled: boolean; run(a: SigninAction): Promise<void> | void }) {
  const way = WAYS[action];
  const noteId = `signin-way-${action}`;
  return (
    <div className="mt-[12px]">
      <Button
        type={kind === 'primary' ? 'submit' : 'button'}
        kind={kind}
        full
        icon={way.icon}
        label={way.label}
        disabled={disabled}
        aria-describedby={way.note ? noteId : undefined}
        // A press on the submit button also submits the form; handled here so the button holds its pending look.
        onClick={(event) => {
          event.preventDefault();
          return run(action);
        }}
      />
      {way.note && (
        <p id={noteId} className="mt-[8px] text-caption text-sub">
          <Phrases text={way.note} />
        </p>
      )}
    </div>
  );
}
