import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Copy } from 'lucide-react';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@/shared/limits';
import { validateProfileName } from '@/shared/names';
import { api, type SessionInfo } from '../api';
import { AdminPanel } from '../components/AdminPanel';
import { apiErrorText, NUDGE_TEXT, nameErrorText } from '../copy';
import { copyText } from '../lib/clipboard';
import { useSession } from '../session';

const inputCls = 'rounded-md border border-neutral-300 px-3 py-2 text-base';
const primaryCls = 'rounded-md bg-black px-4 py-2 text-white disabled:opacity-40';
const btn = 'rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-40';

export function Settings() {
  const { me, refreshMe, logout } = useSession();

  // profile name
  const [profileName, setProfileName] = useState(me.profileName);
  const [nameBusy, setNameBusy] = useState(false);
  const [nameMsg, setNameMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const check = validateProfileName(profileName);
  const nameError = profileName.length > 0 && !check.ok ? nameErrorText[check.error] : null;
  const nameChanged = check.ok && check.value !== me.profileName;

  async function saveName(e: FormEvent) {
    e.preventDefault();
    if (!check.ok || !nameChanged || nameBusy) return;
    setNameBusy(true);
    setNameMsg(null);
    try {
      await api.updateProfile(check.value);
      await refreshMe();
      setNameMsg({ ok: true, text: 'บันทึกแล้ว' });
    } catch (err) {
      setNameMsg({ ok: false, text: apiErrorText(err) });
    } finally {
      setNameBusy(false);
    }
  }

  const [copied, setCopied] = useState(false);
  async function copyUsername() {
    const ok = await copyText(me.username);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 2000);
  }

  // password
  const [password, setPassword] = useState('');
  const [logoutOthers, setLogoutOthers] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const pwShort = password.length > 0 && password.length < PASSWORD_MIN_LENGTH;

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    if (password.length < PASSWORD_MIN_LENGTH || pwBusy) return;
    setPwBusy(true);
    setPwMsg(null);
    try {
      await api.setPassword(password, logoutOthers);
      setPassword('');
      setPwMsg({ ok: true, text: 'ตั้งรหัสผ่านแล้ว' });
      await refreshMe();
      if (logoutOthers) await loadSessions();
    } catch (err) {
      setPwMsg({ ok: false, text: apiErrorText(err, { too_short: `รหัสผ่านต้องยาวอย่างน้อย ${PASSWORD_MIN_LENGTH} ตัวอักษร` }) });
    } finally {
      setPwBusy(false);
    }
  }

  // devices
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const loadSessions = useCallback(async () => {
    try {
      setSessions(await api.sessions());
      setSessionsError(null);
    } catch (err) {
      setSessionsError(apiErrorText(err));
    }
  }, []);
  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  async function revoke(id: string) {
    try {
      await api.revokeSession(id);
    } catch (err) {
      setSessionsError(apiErrorText(err));
    }
    await loadSessions();
  }

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="profile-h" className="flex flex-col gap-3">
        <h2 id="profile-h" className="font-semibold">
          โปรไฟล์
        </h2>
        <form onSubmit={saveName} className="flex flex-col gap-2">
          <label htmlFor="settings-name" className="text-sm font-medium">
            ชื่อโปรไฟล์
          </label>
          <input
            id="settings-name"
            value={profileName}
            onChange={(e) => {
              setProfileName(e.target.value);
              setNameMsg(null);
            }}
            aria-describedby="settings-name-msg"
            className={inputCls}
          />
          <p id="settings-name-msg" role="alert" className={`min-h-5 text-sm ${nameMsg?.ok ? 'text-green-700' : 'text-red-600'}`}>
            {nameError ?? nameMsg?.text}
          </p>
          <button type="submit" disabled={!nameChanged || nameBusy} className={`${primaryCls} self-start`}>
            บันทึก
          </button>
        </form>
        <div className="flex items-center gap-2">
          <p className="text-sm">
            username: <span className="font-mono">{me.username}</span>
          </p>
          <button type="button" onClick={() => void copyUsername()} className={`${btn} inline-flex items-center gap-1`}>
            <Copy size={14} aria-hidden="true" />
            {copied ? 'คัดลอกแล้ว' : 'คัดลอก'}
          </button>
        </div>
      </section>

      <section aria-labelledby="password-h" className="flex flex-col gap-2">
        <h2 id="password-h" className="font-semibold">
          รหัสผ่าน
        </h2>
        {!me.hasPassword && (
          <p role="note" className="rounded-md bg-amber-50 p-3 text-sm">
            {NUDGE_TEXT}
          </p>
        )}
        <form onSubmit={savePassword} className="flex flex-col gap-2">
          <label htmlFor="settings-password" className="text-sm font-medium">
            {me.hasPassword ? 'รหัสผ่านใหม่' : 'ตั้งรหัสผ่าน'}
          </label>
          <input
            id="settings-password"
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setPwMsg(null);
            }}
            maxLength={PASSWORD_MAX_LENGTH}
            autoComplete="new-password"
            aria-describedby="settings-password-msg"
            className={inputCls}
          />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={logoutOthers} onChange={(e) => setLogoutOthers(e.target.checked)} />
            ออกจากระบบเครื่องอื่นทั้งหมด
          </label>
          <p id="settings-password-msg" role="alert" className={`min-h-5 text-sm ${pwMsg?.ok ? 'text-green-700' : 'text-red-600'}`}>
            {pwShort ? `รหัสผ่านต้องยาวอย่างน้อย ${PASSWORD_MIN_LENGTH} ตัวอักษร` : pwMsg?.text}
          </p>
          <button type="submit" disabled={password.length < PASSWORD_MIN_LENGTH || pwBusy} className={`${primaryCls} self-start`}>
            {me.hasPassword ? 'เปลี่ยนรหัสผ่าน' : 'ตั้งรหัสผ่าน'}
          </button>
        </form>
      </section>

      <section aria-labelledby="devices-h" className="flex flex-col gap-2">
        <h2 id="devices-h" className="font-semibold">
          อุปกรณ์
        </h2>
        {sessionsError && (
          <p role="alert" className="text-sm text-red-600">
            {sessionsError}
          </p>
        )}
        <ul className="divide-y divide-neutral-100">
          {(sessions ?? []).map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block truncate">
                  {s.deviceLabel}
                  {s.current && ' (เครื่องนี้)'}
                </span>
                <span className="block text-xs text-neutral-500">
                  ใช้ล่าสุด {new Date(s.lastSeenAt).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })}
                </span>
              </span>
              {s.current ? (
                <button type="button" className={btn} onClick={() => void logout()}>
                  ออกจากระบบเครื่องนี้
                </button>
              ) : (
                <button type="button" className={btn} onClick={() => void revoke(s.id)}>
                  ออกจากระบบ
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {me.isAdmin && <AdminPanel />}
    </div>
  );
}
