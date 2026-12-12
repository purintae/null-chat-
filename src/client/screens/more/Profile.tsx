import { Check } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { validateProfileName } from '@/shared/names';
import { api } from '../../api';
import { MyLink } from '../../components/MyLink';
import { apiErrorText, nameErrorText } from '../../copy';
import { useNav } from '../../nav/NavProvider';
import { useSession } from '../../session';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { Screen } from '../../ui/Screen';
import { TextField } from '../../ui/TextField';
import { toast } from '../../ui/toast';
import { NavBar } from '../../ui/TopBar';

/**
 * My profile, `/more/profile` (spec 6.5), from the more tab's card: the name, with the sign-up
 * rules, and my link. "บันทึกแล้ว" says the server took the name. Reading my account back
 * (`refreshMe`) is a separate step: when only that fails, the name is still saved, so the page
 * says so and offers to read it again in a toast, instead of calling the save a failure.
 */
export function Profile() {
  const nav = useNav();
  const { me, refreshMe } = useSession();
  const [name, setName] = useState(me.profileName);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // What the server holds now, while `me` may still be the old account (refreshMe failed).
  const [savedName, setSavedName] = useState<string | null>(null);
  const busy = useRef(false);

  const check = validateProfileName(name);
  const shapeError = name.length > 0 && !check.ok ? nameErrorText[check.error] : null;
  const current = savedName ?? me.profileName;
  const changed = check.ok && check.value !== current;

  async function readBack() {
    try {
      await refreshMe();
      setSavedName(null);
    } catch {
      toast('บันทึกแล้ว แต่ยังโหลดชื่อใหม่ไม่ได้', { action: { label: 'ลองใหม่', onAction: () => void readBack() } });
    }
  }

  async function save() {
    if (busy.current) return;
    if (!check.ok) {
      setServerError(nameErrorText[check.error]);
      return;
    }
    if (!changed) return;
    busy.current = true;
    setServerError(null);
    setSaved(false);
    try {
      await api.updateProfile(check.value);
    } catch (err) {
      setServerError(apiErrorText(err, nameErrorText));
      busy.current = false;
      return;
    }
    setName(check.value);
    setSavedName(check.value);
    setSaved(true);
    busy.current = false;
    await readBack();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  return (
    <Screen bar={<NavBar onBack={nav.back} title="โปรไฟล์" />}>
      <div aria-hidden className="flex justify-center px-[16px] pt-[8px]">
        <Avatar name={current} avatarId={me.avatarId} size={96} />
      </div>

      <section aria-label="ชื่อโปรไฟล์" className="px-[16px] pt-[16px] pb-[8px]">
        <form onSubmit={onSubmit} noValidate>
          <TextField
            id="profile-name"
            label="ชื่อโปรไฟล์"
            value={name}
            onChange={(v) => {
              setName(v);
              setServerError(null);
              setSaved(false);
            }}
            error={shapeError ?? serverError}
            hint="ชื่อที่เพื่อนเห็น เปลี่ยนชื่อแล้ว username ยังเหมือนเดิม"
            autoComplete="name"
            autoCapitalize="words"
            enterKeyHint="done"
            action={
              <Button
                type="submit"
                label="บันทึก"
                disabled={!changed}
                // A press also submits the form; handled here so the button holds its pending look.
                onClick={(event) => {
                  event.preventDefault();
                  return save();
                }}
              />
            }
          />
        </form>
        {/* Always in the page, so the answer is read out when it appears. */}
        <p role="status" className="text-caption text-ink">
          {saved && (
            <span className="mt-[8px] flex items-center gap-[8px]">
              <Check aria-hidden className="size-[16px] shrink-0" />
              บันทึกแล้ว
            </span>
          )}
        </p>
      </section>

      <hr className="mx-[16px] mt-[12px] border-line" />

      <MyLink />
    </Screen>
  );
}
