import { Camera, Check, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { validateProfileName } from '@/shared/names';
import { api } from '../../api';
import { CropScreen } from '../../components/CropScreen';
import { MyLink } from '../../components/MyLink';
import { apiErrorText, avatarErrorText, nameErrorText } from '../../copy';
import { squareCrop } from '../../files/resize';
import type { SourceSquare } from '../../lib/crop';
import { useNav } from '../../nav/NavProvider';
import { useSession } from '../../session';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { Screen } from '../../ui/Screen';
import { TextField } from '../../ui/TextField';
import { toast } from '../../ui/toast';
import { NavBar } from '../../ui/TopBar';

/** A picked photo, decoded: `natural` is its size as the browser draws it (orientation applied). */
interface Picked {
  file: File;
  url: string;
  natural: { w: number; h: number };
}

/** Loads the picked file in an `<img>` (which honours EXIF) to learn its drawn size; null when it cannot be opened. */
function openPicked(file: File): Promise<Picked | null> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const natural = { w: img.naturalWidth, h: img.naturalHeight };
      if (natural.w > 0 && natural.h > 0) resolve({ file, url, natural });
      else {
        URL.revokeObjectURL(url);
        resolve(null);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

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
  // The photo: what the server holds now (`me` may still be the old account when refreshMe failed), and the picked file being cropped.
  const [savedAvatar, setSavedAvatar] = useState<{ id: string | null } | null>(null);
  const avatarId = savedAvatar ? savedAvatar.id : me.avatarId;
  const [picked, setPicked] = useState<Picked | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const pickedUrl = picked?.url;
  // Every object URL made here is revoked: when the screen closes, and when the page goes.
  useEffect(() => {
    if (!pickedUrl) return;
    return () => URL.revokeObjectURL(pickedUrl);
  }, [pickedUrl]);
  // The button that opened the crop screen takes focus back when it closes.
  const pickSeq = useRef(0);
  const photoRow = useRef<HTMLDivElement>(null);
  const focusAfter = useRef(false);
  // A decode still running when the page goes is discarded (see onPick).
  useEffect(
    () => () => {
      pickSeq.current++;
    },
    [],
  );
  // After a photo is added or removed the pressed button may be gone: focus the first photo button now there,
  // once it has rendered, unless the user has moved focus meanwhile.
  useEffect(() => {
    if (!focusAfter.current) return;
    focusAfter.current = false;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      const row = photoRow.current;
      if (active && active !== document.body && !row?.contains(active)) return;
      row?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [avatarId]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (picked) wasOpen.current = true;
    else if (wasOpen.current) {
      wasOpen.current = false;
      if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    }
  }, [picked]);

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

  async function readBackAvatar() {
    try {
      await refreshMe();
      setSavedAvatar(null);
    } catch {
      toast('บันทึกแล้ว แต่ยังโหลดรูปใหม่ไม่ได้', { action: { label: 'ลองใหม่', onAction: () => void readBackAvatar() } });
    }
  }

  function openPicker(event: { currentTarget: HTMLElement }) {
    opener.current = event.currentTarget;
    fileInput.current?.click();
  }

  async function onPick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // so the same file can be picked again
    if (!file) return;
    const seq = ++pickSeq.current;
    const next = await openPicked(file);
    // A newer pick, or the page gone, while this one decoded: drop it.
    if (seq !== pickSeq.current) {
      if (next) URL.revokeObjectURL(next.url);
      return;
    }
    if (!next) {
      toast('เปิดรูปนี้ไม่ได้');
      return;
    }
    setPicked(next);
  }

  async function usePhoto(square: SourceSquare) {
    if (!picked) return;
    const blob = await squareCrop(picked.file, square);
    if (!blob) {
      toast('เปิดรูปนี้ไม่ได้');
      return;
    }
    let id: string;
    try {
      id = (await api.setAvatar(blob)).avatarId;
    } catch (err) {
      toast(apiErrorText(err, avatarErrorText));
      return;
    }
    opener.current = null; // focus goes to the first photo button instead (below)
    focusAfter.current = true;
    setPicked(null);
    setSavedAvatar({ id });
    toast('เปลี่ยนรูปโปรไฟล์แล้ว');
    await readBackAvatar();
  }

  async function removePhoto() {
    try {
      await api.deleteAvatar();
    } catch (err) {
      toast(apiErrorText(err, avatarErrorText));
      return;
    }
    focusAfter.current = true;
    setSavedAvatar({ id: null });
    toast('ลบรูปโปรไฟล์แล้ว');
    await readBackAvatar();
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
      <div className="flex flex-col items-center gap-[12px] px-[16px] pt-[8px] pb-[16px]">
        <div aria-hidden>
          <Avatar name={current} avatarId={avatarId} size={96} />
        </div>
        <div ref={photoRow} className="flex gap-[8px]">
          <Button kind="secondary" size="sm" icon={Camera} label={avatarId ? 'เปลี่ยนรูป' : 'เพิ่มรูป'} onClick={openPicker} />
          {avatarId && <Button kind="secondary" size="sm" icon={Trash2} label="ลบรูป" onClick={removePhoto} className="text-danger!" />}
        </div>
        <input ref={fileInput} type="file" accept="image/*" hidden tabIndex={-1} aria-hidden onChange={(e) => void onPick(e)} />
      </div>

      <section aria-label="ชื่อโปรไฟล์" className="px-[16px] pt-[8px] pb-[8px]">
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
      {picked && <CropScreen url={picked.url} natural={picked.natural} onCancel={() => setPicked(null)} onConfirm={usePhoto} />}
    </Screen>
  );
}
