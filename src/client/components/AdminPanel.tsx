import { Check, CircleAlert, CircleX, Copy } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type AdminUser } from '../api';
import { apiErrorText } from '../copy';
import { copyText } from '../lib/clipboard';
import { FREE_QUOTA_BYTES, gbText, storageFigures } from '../lib/media';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { useConfirm } from '../ui/confirm';
import { TextField } from '../ui/TextField';
import { toast } from '../ui/toast';
import { SECTION_TITLE } from './MyLink';

interface Storage {
  usedBytes: number;
  warnBytes: number;
  blockBytes: number;
}

/**
 * File storage (Figma P10): what is used against the free 10 GB, a bar with a mark at the warning and one at
 * the point the app stops taking files, and a note once usage passes the warning. Loaded each time the page opens.
 */
function StorageCard() {
  const [storage, setStorage] = useState<Storage | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    api.adminStorage().then(setStorage, () => setFailed(true));
  }, []);
  useEffect(load, [load]);

  const f = storage ? storageFigures(storage) : null;
  return (
    <section aria-labelledby="admin-storage" className="px-[16px] pt-[16px]">
      <h2 id="admin-storage" className={SECTION_TITLE}>
        พื้นที่ไฟล์
      </h2>
      <div className="mt-[8px] rounded-[20px] bg-surface p-[16px]">
        {failed ? (
          <div className="flex items-center justify-between gap-[12px]">
            <p role="alert" className="text-caption text-danger">
              ดูพื้นที่ไม่ได้ในตอนนี้
            </p>
            <Button kind="ghost" size="sm" label="ลองใหม่" onClick={load} />
          </div>
        ) : storage && f ? (
          <>
            <p className="text-ink">
              <span className="text-title-lg font-bold tabular-nums">{gbText(storage.usedBytes)}</span>
              <span className="text-secondary text-sub"> จาก {gbText(FREE_QUOTA_BYTES)} ที่ใช้ฟรี</span>
            </p>
            <div
              role="meter"
              aria-label="พื้นที่ไฟล์ที่ใช้"
              aria-valuemin={0}
              aria-valuemax={f.scale}
              aria-valuenow={Math.min(storage.usedBytes, f.scale)}
              aria-valuetext={`ใช้แล้ว ${gbText(storage.usedBytes)}`}
              className="relative mt-[12px] h-[8px] rounded-full bg-chip"
            >
              <div className="h-full rounded-full bg-ink" style={{ width: `${f.fill * 100}%` }} />
              {[f.warnAt, f.blockAt].map((at) => (
                <span key={at} aria-hidden className="absolute top-1/2 h-[16px] w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink [box-shadow:0_0_0_2px_var(--color-surface)]" style={{ left: `${at * 100}%` }} />
              ))}
            </div>
            <p className="mt-[8px] text-caption text-sub">
              เตือนที่ {gbText(storage.warnBytes)} · หยุดรับไฟล์ใหม่ที่ {gbText(storage.blockBytes)}
            </p>
            {f.level !== 'ok' && (
              <p role="status" className="mt-[12px] flex items-start gap-[8px] rounded-[12px] bg-attention px-[12px] py-[10px] text-caption text-ink">
                <CircleAlert aria-hidden className="mt-px size-[16px] shrink-0" />
                <span>
                  {f.level === 'full'
                    ? 'เต็มแล้ว แอปหยุดรับไฟล์ใหม่ ส่วนข้อความยังส่งได้ตามปกติ'
                    : `ใกล้เต็มแล้ว เหลืออีก ${gbText(f.leftBytes)} แอปจะหยุดรับไฟล์ใหม่ ส่วนข้อความยังส่งได้ตามปกติ`}
                </span>
              </p>
            )}
          </>
        ) : (
          <p role="status" className="text-caption text-sub">
            กำลังโหลด…
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * Admin only (the admin page, `/more/admin`): look up a user by username, issue a one-time login
 * code, disable or delete. Disable and delete are asked in the app's alert dialog first.
 */
export function AdminPanel() {
  const confirm = useConfirm();
  const [username, setUsername] = useState('');
  const [user, setUser] = useState<AdminUser | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const busy = useRef(false);

  function reset() {
    setUser(null);
    setCode(null);
    setDone(null);
    setError(null);
    setLookupError(null);
  }

  async function lookup() {
    const name = username.trim();
    if (busy.current) return;
    if (!name) {
      setLookupError('ใส่ username ที่ต้องการจัดการ');
      return;
    }
    busy.current = true;
    reset();
    try {
      setUser(await api.adminLookup(name));
    } catch (err) {
      setLookupError(err instanceof ApiError && err.status === 404 ? 'ไม่พบ username นี้' : apiErrorText(err));
    } finally {
      busy.current = false;
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void lookup();
  }

  async function run(fn: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setDone(null);
    try {
      await fn();
    } catch (err) {
      setError(apiErrorText(err, { cannot_disable_self: 'ปิดบัญชีของตัวเองไม่ได้', cannot_delete_self: 'ลบบัญชีของตัวเองไม่ได้' }));
    } finally {
      busy.current = false;
    }
  }

  const issueCode = (u: AdminUser) =>
    run(async () => {
      setCode(await api.adminLoginCode(u.username));
    });

  async function disable(u: AdminUser) {
    const answer = await confirm({
      title: `ปิดบัญชี ${u.username}?`,
      body: 'ทุกเครื่องของบัญชีนี้จะถูกออกจากระบบ และเข้าใหม่ไม่ได้',
      confirmLabel: 'ปิดบัญชี',
      cancelLabel: 'ยกเลิก',
      destructive: 'confirm',
    });
    if (answer !== true) return;
    await run(async () => {
      await api.adminDisableUser(u.id);
      setCode(null);
      setUser(await api.adminLookup(u.username));
      setDone('ปิดบัญชีแล้ว');
    });
  }

  async function remove(u: AdminUser) {
    const answer = await confirm({
      title: `ลบบัญชี ${u.username}?`,
      body: 'ลบแล้วกู้คืนไม่ได้',
      confirmLabel: 'ลบบัญชี',
      cancelLabel: 'ยกเลิก',
      destructive: 'confirm',
    });
    if (answer !== true) return;
    await run(async () => {
      await api.adminDeleteUser(u.id);
      setUser(null);
      setCode(null);
      setDone(`ลบบัญชี ${u.username} แล้ว`);
    });
  }

  async function copyCode(value: string) {
    toast((await copyText(value)) ? 'คัดลอกแล้ว' : 'ทำไม่สำเร็จ ลองอีกครั้ง');
  }

  const disabled = user !== null && user.disabledAt !== null;

  return (
    <>
      <StorageCard />
      <section aria-labelledby="admin-find" className="px-[16px] pt-[16px] pb-[8px]">
        <h2 id="admin-find" className={SECTION_TITLE}>
          ค้นหาบัญชี
        </h2>
        <form onSubmit={onSubmit} noValidate className="mt-[8px]">
          <TextField
            id="admin-username"
            label="username ที่ต้องการจัดการ"
            hideLabel
            placeholder="username"
            value={username}
            onChange={(v) => {
              setUsername(v);
              setLookupError(null);
            }}
            error={lookupError}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            action={
              <Button
                type="submit"
                label="ค้นหา"
                // A press also submits the form; handled here so the button holds its pending look.
                onClick={(event) => {
                  event.preventDefault();
                  return lookup();
                }}
              />
            }
          />
        </form>
        {/* Always in the page, so an outcome is read out when it appears. */}
        <p role="status" className="text-caption text-ink">
          {done && (
            <span className="mt-[8px] flex items-start gap-[8px]">
              <Check aria-hidden className="mt-px size-[16px] shrink-0" />
              <span className="[overflow-wrap:anywhere]">{done}</span>
            </span>
          )}
        </p>
      </section>

      {user && (
        <section aria-label={`บัญชี ${user.username}`} className="px-[16px] pt-[16px]">
          <div className="flex items-center gap-[12px]">
            <Avatar name={user.profileName} avatarId={user.avatarId} size={48} />
            <p className="flex min-w-0 flex-col">
              <span className="text-body font-bold text-ink [overflow-wrap:anywhere]">{user.profileName}</span>
              <span className="text-secondary text-sub [overflow-wrap:anywhere]">
                {user.username}
                {disabled && ' · ปิดบัญชีแล้ว'}
              </span>
            </p>
          </div>

          <div className="mt-[16px] flex flex-wrap gap-x-[8px] gap-y-[12px]">
            <Button kind="secondary" size="md" label="ออกโค้ดเข้าครั้งเดียว" disabled={disabled} onClick={() => issueCode(user)} />
            <Button kind="secondary" size="md" label="ปิดบัญชี" disabled={disabled} onClick={() => disable(user)} />
            <Button kind="danger" size="md" label="ลบบัญชี" onClick={() => remove(user)} />
          </div>

          {/* An error has its icon as well as its colour (spec 13). */}
          <p aria-live="polite" className="text-caption text-danger">
            {error && (
              <span className="mt-[8px] flex items-start gap-[8px]">
                <CircleX aria-hidden className="mt-px size-[16px] shrink-0" />
                <span>{error}</span>
              </span>
            )}
          </p>

          {code && (
            <div role="status" className="mt-[16px] flex items-center gap-[12px] rounded-[16px] bg-surface px-[16px] py-[12px]">
              <p className="flex min-w-0 flex-1 flex-col">
                <span className="text-caption font-bold text-sub">โค้ดเข้าครั้งเดียว</span>
                <span className="text-title-lg font-bold tracking-[0.12em] text-ink tabular-nums select-text">{code.code}</span>
                <span className="text-caption text-sub">
                  ใช้ได้ครั้งเดียว หมดอายุ {new Date(code.expiresAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
                </span>
              </p>
              <Button kind="secondary" size="sm" icon={Copy} label="คัดลอก" aria-label="คัดลอกโค้ด" onClick={() => copyCode(code.code)} />
            </div>
          )}
        </section>
      )}
    </>
  );
}
