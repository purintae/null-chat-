import { Check, Eye, EyeOff } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@/shared/limits';
import { api } from '../../api';
import { apiErrorText } from '../../copy';
import { useNav } from '../../nav/NavProvider';
import { useSession } from '../../session';
import { Button } from '../../ui/Button';
import { controlLabelClass, useGlassControlLook } from '../../ui/glassControl';
import { Phrases } from '../../ui/Phrases';
import { Screen } from '../../ui/Screen';
import { TextField } from '../../ui/TextField';
import { toast } from '../../ui/toast';
import { NavBar } from '../../ui/TopBar';

const TOO_SHORT = `รหัสผ่านต้องยาวอย่างน้อย ${PASSWORD_MIN_LENGTH} ตัวอักษร`;

/**
 * My password, `/more/password` (spec 6.5): set one, or change it. One field (with show/hide, as
 * there is no second field to catch a typo) and "ออกจากระบบเครื่องอื่นทั้งหมด", the kit's Checkbox
 * (Jean's choice, 2026-12-15) with its note as the label's second line.
 * Errors sit under the field (spec 12). A failed read-back of my account after a saved password is
 * a toast with a retry, not a failure of the save.
 */
export function Password() {
  const nav = useNav();
  const { me, refreshMe } = useSession();
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [logoutOthers, setLogoutOthers] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const busy = useRef(false);
  const look = useGlassControlLook();

  async function readBack() {
    try {
      await refreshMe();
    } catch {
      toast('ตั้งรหัสผ่านแล้ว แต่ยังโหลดข้อมูลบัญชีใหม่ไม่ได้', { action: { label: 'ลองใหม่', onAction: () => void readBack() } });
    }
  }

  async function save() {
    if (busy.current) return;
    if (password.length < PASSWORD_MIN_LENGTH) {
      setError(TOO_SHORT);
      return;
    }
    busy.current = true;
    setError(null);
    setDone(null);
    const changing = me.hasPassword;
    try {
      await api.setPassword(password, logoutOthers);
    } catch (err) {
      setError(apiErrorText(err, { too_short: TOO_SHORT }));
      busy.current = false;
      return;
    }
    setPassword('');
    setShown(false);
    setLogoutOthers(false);
    setDone(`${changing ? 'เปลี่ยนรหัสผ่านแล้ว' : 'ตั้งรหัสผ่านแล้ว'}${logoutOthers ? ' และออกจากระบบเครื่องอื่นแล้ว' : ''}`);
    busy.current = false;
    await readBack();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  return (
    <Screen bar={<NavBar onBack={nav.back} title="รหัสผ่าน" />}>
      <form onSubmit={onSubmit} noValidate className="px-[16px] pt-[16px] pb-[8px]">
        <p className="text-secondary text-sub">
          <Phrases text="ใช้คู่กับ username เพื่อเข้าบัญชีนี้จากเครื่องอื่น หรือตอนเครื่องหาย" />
        </p>
        {/* For password managers: the account this password belongs to. */}
        <input type="text" name="username" autoComplete="username" value={me.username} readOnly hidden />
        <TextField
          id="password-new"
          className="mt-[16px]"
          label={me.hasPassword ? 'รหัสผ่านใหม่' : 'รหัสผ่าน'}
          type={shown ? 'text' : 'password'}
          value={password}
          onChange={(v) => {
            setPassword(v);
            setError(null);
            setDone(null);
          }}
          error={error}
          hint={`อย่างน้อย ${PASSWORD_MIN_LENGTH} ตัวอักษร`}
          maxLength={PASSWORD_MAX_LENGTH}
          autoComplete="new-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          action={
            <Button
              kind="ghost"
              iconOnly
              icon={shown ? EyeOff : Eye}
              label={shown ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
              onClick={() => setShown((s) => !s)}
            />
          }
        />

        <div className={`mt-[12px] flex min-h-[48px] items-center ${controlLabelClass()}`}>
          <Checkbox
            label="ออกจากระบบเครื่องอื่นทั้งหมด"
            description="เครื่องอื่นต้องเข้าใหม่ด้วยรหัสผ่านนี้"
            checked={logoutOthers}
            onChange={setLogoutOthers}
            theme={look.theme}
            color={look.accent}
          />
        </div>

        <div className="mt-[24px]">
          <Button
            type="submit"
            full
            label={me.hasPassword ? 'เปลี่ยนรหัสผ่าน' : 'ตั้งรหัสผ่าน'}
            // A press also submits the form; handled here so the button holds its pending look.
            onClick={(event) => {
              event.preventDefault();
              return save();
            }}
          />
        </div>
        {/* Always in the page, so the answer is read out when it appears. */}
        <p role="status" className="text-caption text-ink">
          {done && (
            <span className="mt-[12px] flex items-start gap-[8px]">
              <Check aria-hidden className="mt-px size-[16px] shrink-0" />
              <Phrases text={done} />
            </span>
          )}
        </p>
      </form>
    </Screen>
  );
}
