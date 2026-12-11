import { useState, type FormEvent } from 'react';
import { api, ApiError, type AdminUser } from '../api';
import { apiErrorText } from '../copy';

const btn = 'rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-40';

type Confirm = 'disable' | 'delete' | null;

/** Admin only: look up a user by username, issue a one-time login code, disable or delete. */
export function AdminPanel() {
  const [username, setUsername] = useState('');
  const [user, setUser] = useState<AdminUser | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  function reset() {
    setUser(null);
    setCode(null);
    setConfirm(null);
    setDone(null);
    setError(null);
  }

  async function lookup(e: FormEvent) {
    e.preventDefault();
    const name = username.trim();
    if (!name || busy) return;
    setBusy(true);
    reset();
    try {
      setUser(await api.adminLookup(name));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? 'ไม่พบ username นี้' : apiErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await fn();
    } catch (err) {
      setError(apiErrorText(err, { cannot_disable_self: 'ปิดบัญชีของตัวเองไม่ได้', cannot_delete_self: 'ลบบัญชีของตัวเองไม่ได้' }));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  const issueCode = () =>
    run(async () => {
      setCode(await api.adminLoginCode(user!.username));
    });
  const disable = () =>
    run(async () => {
      await api.adminDisableUser(user!.id);
      setUser(await api.adminLookup(user!.username));
      setDone('ปิดบัญชีแล้ว');
    });
  const remove = () =>
    run(async () => {
      await api.adminDeleteUser(user!.id);
      setUser(null);
      setCode(null);
      setDone('ลบบัญชีแล้ว');
    });

  return (
    <section aria-labelledby="admin-h" className="flex flex-col gap-3 rounded-md border border-neutral-300 p-3">
      <h2 id="admin-h" className="font-semibold">
        สำหรับ admin
      </h2>
      <form onSubmit={lookup} className="flex gap-2">
        <label htmlFor="admin-username" className="sr-only">
          username ที่ต้องการจัดการ
        </label>
        <input
          id="admin-username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="username"
          autoCapitalize="none"
          autoCorrect="off"
          className="min-w-0 flex-1 rounded-md border border-neutral-300 px-3 py-2 text-base"
        />
        <button type="submit" disabled={!username.trim() || busy} className={btn}>
          ค้นหา
        </button>
      </form>
      <p role="alert" className="min-h-5 text-sm text-red-600">
        {error}
      </p>
      {done && (
        <p role="status" className="text-sm text-green-700">
          {done}
        </p>
      )}

      {user && (
        <div className="flex flex-col gap-3">
          <p>
            <span className="font-medium">{user.profileName}</span>{' '}
            <span className="text-sm text-neutral-500">
              {user.username}
              {user.disabledAt !== null && ' · ปิดบัญชีแล้ว'}
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} disabled={busy || user.disabledAt !== null} onClick={() => void issueCode()}>
              ออกโค้ดเข้าครั้งเดียว
            </button>
            <button type="button" className={btn} disabled={busy || user.disabledAt !== null} onClick={() => setConfirm('disable')}>
              ปิดบัญชี
            </button>
            <button type="button" className={btn} disabled={busy} onClick={() => setConfirm('delete')}>
              ลบบัญชี
            </button>
          </div>

          {code && (
            <p role="status" className="rounded-md bg-neutral-100 p-3">
              โค้ด: <span className="font-mono text-lg tracking-widest">{code.code}</span>
              <span className="block text-sm text-neutral-600">
                ใช้ได้ครั้งเดียว หมดอายุ{' '}
                {new Date(code.expiresAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
              </span>
            </p>
          )}

          {confirm && (
            <div role="alertdialog" aria-labelledby="admin-confirm" className="rounded-md border border-red-300 bg-red-50 p-3">
              <p id="admin-confirm" className="mb-3 text-sm">
                {confirm === 'disable'
                  ? `ปิดบัญชี ${user.username}? ทุกเครื่องของบัญชีนี้จะถูกออกจากระบบและเข้าใหม่ไม่ได้`
                  : `ลบบัญชี ${user.username}? ลบแล้วกู้คืนไม่ได้`}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void (confirm === 'disable' ? disable() : remove())}
                  className="rounded-md bg-red-700 px-3 py-1.5 text-sm text-white disabled:opacity-40"
                >
                  {confirm === 'disable' ? 'ยืนยันปิดบัญชี' : 'ยืนยันลบบัญชี'}
                </button>
                <button type="button" className={btn} onClick={() => setConfirm(null)}>
                  ยกเลิก
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
