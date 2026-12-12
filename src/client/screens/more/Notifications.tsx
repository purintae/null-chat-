import { Bell, BellOff, SquarePlus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../api';
import { apiErrorText } from '../../copy';
import { disablePush, enablePush, isPushOn, pushSupport, type PushSupport } from '../../push/push';
import { useNav } from '../../nav/NavProvider';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { ListGroup } from '../../ui/ListGroup';
import { Phrases } from '../../ui/Phrases';
import { Screen } from '../../ui/Screen';
import { SwitchRow } from '../../ui/Switch';
import { toast } from '../../ui/toast';
import { NavBar } from '../../ui/TopBar';

const NOTE = 'ตั้งแยกกันในแต่ละเครื่อง · ปิดแจ้งเตือนรายห้องได้ที่หน้าของเพื่อน';
const UNSUPPORTED = 'เบราว์เซอร์นี้ยังไม่รองรับการแจ้งเตือน';
const ENABLE_FAILED = 'เปิดการแจ้งเตือนไม่สำเร็จ ลองอีกครั้ง';

/**
 * "เพิ่มเติม › การแจ้งเตือน", `/more/notifications` (Figma P9.2 to P9.5): one switch for this device,
 * and a test button while it is on. A device that cannot take pushes says why above the (flat)
 * switch: blocked in the device's settings, or iPhone Safari outside the home-screen app (which
 * opens the install guide). What shows is always re-read from the browser, never assumed: after each
 * change, and when the page comes back to the front (the person may have fixed the setting).
 */
export function Notifications() {
  const nav = useNav();
  const [support, setSupport] = useState<PushSupport>(pushSupport);
  const [on, setOn] = useState(false);
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const call = ++latest.current;
    const s = pushSupport();
    const v = s === 'ok' ? await isPushOn() : false;
    if (call !== latest.current) return;
    setSupport(s);
    setOn(v);
  }, []);

  useEffect(() => {
    void refresh();
    const again = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [refresh]);

  function change(turnOn: boolean) {
    // enablePush asks for permission first thing: nothing may run (or be awaited) before it.
    const done = turnOn
      ? enablePush().then((r) => {
          if (r === 'failed') toast(ENABLE_FAILED);
        })
      : disablePush();
    void done.then(refresh);
  }

  async function sendTest() {
    try {
      await api.pushTest();
      toast('ส่งแจ้งเตือนทดสอบแล้ว');
    } catch (err) {
      toast(err instanceof ApiError && err.status === 429 ? 'ทดสอบบ่อยเกินไป ลองใหม่ภายหลัง' : apiErrorText(err));
    }
  }

  return (
    <Screen bar={<NavBar onBack={nav.back} title="การแจ้งเตือน" />}>
      {support === 'denied' && (
        <div className="px-[16px] pt-[8px]">
          <Banner icon={BellOff}>
            <p className="font-bold">เครื่องนี้ปิดการแจ้งเตือนของแอปไว้</p>
            <p className="text-caption">
              <Phrases text="เปิดได้ที่การตั้งค่าของเครื่อง แล้วกลับมาที่หน้านี้" />
            </p>
          </Banner>
        </div>
      )}
      {support === 'needs-install' && (
        <div className="px-[16px] pt-[8px]">
          <Banner icon={SquarePlus}>
            <p className="font-bold">ติดตั้งแอปบนหน้าจอโฮมก่อน</p>
            <p className="text-caption">
              <Phrases text="iPhone รับแจ้งเตือนได้เฉพาะแอปที่เปิดจากหน้าจอโฮม" />
            </p>
            <div className="pt-[8px]">
              <Button size="sm" label="ดูวิธีติดตั้ง" onClick={() => nav.push({ name: 'install' })} />
            </div>
          </Banner>
        </div>
      )}

      <ListGroup note={support === 'unsupported' ? UNSUPPORTED : NOTE} className="pt-[8px]">
        <li>
          <SwitchRow icon={<Bell aria-hidden />} label="แจ้งเตือนบนเครื่องนี้" checked={on} disabled={support !== 'ok'} onChange={change} />
        </li>
      </ListGroup>

      {on && support === 'ok' && (
        <div className="px-[16px] pt-[12px]">
          <Button kind="secondary" icon={Bell} label="ส่งแจ้งเตือนทดสอบ" onClick={sendTest} />
        </div>
      )}
    </Screen>
  );
}
