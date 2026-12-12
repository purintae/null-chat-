import { Laptop, RefreshCw, Smartphone, Tablet, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type SessionInfo } from '../../api';
import { apiErrorText } from '../../copy';
import { deviceKind, type DeviceKind } from '../../lib/activity';
import { lastUsed, splitSessions } from '../../lib/more';
import { useNav } from '../../nav/NavProvider';
import { useSession } from '../../session';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { ListGroup } from '../../ui/ListGroup';
import { ListRow } from '../../ui/ListRow';
import { Phrases } from '../../ui/Phrases';
import { useRemovalFocus } from '../../ui/removalFocus';
import { Screen } from '../../ui/Screen';
import { toast } from '../../ui/toast';
import { NavBar } from '../../ui/TopBar';
import { serverNow } from '../../clock';

const DEVICE_ICON: Record<DeviceKind, LucideIcon> = { phone: Smartphone, tablet: Tablet, computer: Laptop };

/**
 * The devices signed in to my account, `/more/devices` (spec 6.5; also where a sign-in in the
 * activity tab leads): this device, marked, then the others, each with "ออกจากระบบ" (asked first:
 * that device has to sign in again). This device signs out from the more tab's own row, which asks
 * the right question (spec 6.5). A failed sign-out is a toast with a retry (spec 12).
 */
export function Devices() {
  const nav = useNav();
  const { me } = useSession();
  const confirm = useConfirm();
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const refocus = useRemovalFocus(list);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const call = ++latest.current;
    try {
      const next = await api.sessions();
      if (call !== latest.current) return;
      setSessions(next);
      setFailed(false);
    } catch {
      if (call === latest.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function revoke(s: SessionInfo) {
    try {
      await api.revokeSession(s.id);
    } catch (err) {
      // Already signed out (from that device, or another of mine): what was asked is done.
      if (!(err instanceof ApiError && err.status === 404)) {
        toast(apiErrorText(err), { action: { label: 'ลองใหม่', onAction: () => void revoke(s) } });
        return;
      }
    }
    refocus(s.id);
    await load();
  }

  async function askRevoke(s: SessionInfo) {
    const answer = await confirm({
      title: `ออกจากระบบ ${s.deviceLabel}?`,
      body: 'เครื่องนั้นต้องเข้าบัญชีใหม่ถึงจะใช้ต่อได้',
      confirmLabel: 'ออกจากระบบ',
      cancelLabel: 'ยกเลิก',
      destructive: 'confirm',
    });
    if (answer === true) await revoke(s);
  }

  const bar = <NavBar onBack={nav.back} title="อุปกรณ์" />;

  if (sessions === null) {
    return (
      <Screen bar={bar}>
        {failed ? (
          <div className="flex flex-col items-center px-[32px] py-[48px] text-center">
            <h2 className="text-title font-bold text-ink">โหลดรายการอุปกรณ์ไม่สำเร็จ</h2>
            <p className="mt-[4px] text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
            <div className="mt-[24px]">
              <Button kind="secondary" size="md" icon={RefreshCw} label="ลองใหม่" onClick={load} />
            </div>
          </div>
        ) : (
          <p role="status" className="px-[16px] py-[48px] text-center text-secondary text-sub">
            กำลังโหลด…
          </p>
        )}
      </Screen>
    );
  }

  const { current, others } = splitSessions(sessions);
  const now = serverNow();

  return (
    <Screen bar={bar}>
      {current && (
        <ListGroup title="เครื่องนี้" className="pt-[16px]">
          <li>
            <ListRow leading={<DeviceIcon label={current.deviceLabel} />} title={current.deviceLabel} subtitle="ใช้อยู่ตอนนี้" />
          </li>
        </ListGroup>
      )}

      <section aria-labelledby="devices-others" className="px-[16px] pt-[24px]">
        <h2 id="devices-others" className="pb-[8px] text-caption font-bold text-sub">
          เครื่องอื่น
        </h2>
        {others.length === 0 ? (
          <p className="text-secondary text-sub">
            <Phrases text="ไม่มีเครื่องอื่นที่เข้าบัญชีนี้อยู่" />
          </p>
        ) : (
          <ul ref={list} className="divide-y divide-line overflow-hidden rounded-[16px] bg-surface">
            {others.map((s) => (
              <li key={s.id} data-key={s.id}>
                <ListRow
                  leading={<DeviceIcon label={s.deviceLabel} />}
                  title={s.deviceLabel}
                  subtitle={lastUsed(s, now)}
                  trailing={<Button kind="secondary" size="sm" label="ออกจากระบบ" aria-label={`ออกจากระบบ ${s.deviceLabel}`} onClick={() => askRevoke(s)} />}
                />
              </li>
            ))}
          </ul>
        )}
        <p className="mt-[8px] text-caption text-sub">
          {/* Without a password there is nothing to change: signing the device out is the whole remedy. */}
          <Phrases text={`ถ้าเห็นเครื่องที่ไม่รู้จัก ให้ออกจากระบบเครื่องนั้น${me.hasPassword ? ' แล้วเปลี่ยนรหัสผ่าน' : ''}`} />
        </p>
      </section>
    </Screen>
  );
}

function DeviceIcon({ label }: { label: string }) {
  const Icon = DEVICE_ICON[deviceKind(label)];
  return <Icon aria-hidden />;
}
