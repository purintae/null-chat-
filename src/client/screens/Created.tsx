import { Check, Copy, KeyRound } from 'lucide-react';
import { useRef, useState } from 'react';
import { SetPasswordSheet } from '../components/SetPasswordSheet';
import { copyText } from '../lib/clipboard';
import { currentPlatform } from '../lib/platform';
import { useSession } from '../session';
import { AuthScreen } from '../ui/AuthScreen';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Phrases } from '../ui/Phrases';
import { toast } from '../ui/toast';

/**
 * "ได้ username" (spec 6.1 step 3, Figma D4), right after signing up and before the app: the new
 * username, large, with a copy button and what it is for; the password nudge, whose button opens
 * the set-a-password sheet over this screen (Figma แผน 3; once a password is set the nudge says so
 * instead, with no way to change it here, and focus lands on that line); then "เข้าใช้งาน". Signed up
 * in iPhone Safari, it also says how to move into the app later.
 */
export function Created({ onEnter }: { onEnter(): void }) {
  const { me } = useSession();
  const [{ ios, standalone }] = useState(currentPlatform);
  const [sheet, setSheet] = useState(false);
  const done = useRef<HTMLParagraphElement>(null);

  async function copy() {
    // The username is on screen and can be selected by hand if the browser refuses.
    toast((await copyText(me.username)) ? 'คัดลอกแล้ว' : 'คัดลอกไม่ได้ กดค้างที่ username เพื่อคัดลอกเอง');
  }

  return (
    <AuthScreen footer={<Button full label="เข้าใช้งาน" onClick={onEnter} />}>
      <h1 className="text-caption font-bold text-sub">บัญชีของคุณพร้อมแล้ว</h1>
      <p className="mt-[8px] text-title-lg font-bold text-ink select-text [overflow-wrap:anywhere]">{me.username}</p>
      <div className="mt-[8px]">
        <Button kind="secondary" size="md" icon={Copy} label="คัดลอก" aria-label={`คัดลอก ${me.username}`} onClick={copy} />
      </div>
      <p className="mt-[8px] text-body text-ink">
        <Phrases text="ใช้ username นี้ตอนเข้าจากเครื่องอื่น และให้เพื่อนใช้แอดคุณ" />
      </p>

      <div className="mt-[16px]">
        {me.hasPassword ? (
          <p ref={done} tabIndex={-1} className="flex items-start gap-[8px] text-secondary text-ink outline-none">
            <Check aria-hidden className="mt-[3px] size-[16px] shrink-0" />
            <Phrases text="ตั้งรหัสผ่านแล้ว เครื่องหายก็กลับเข้ามาได้" />
          </p>
        ) : (
          <Banner>
            <p className="font-bold">ตั้งรหัสผ่านไว้ด้วย</p>
            <p className="mt-[4px] text-caption">
              <Phrases text="เผื่อเครื่องหายจะได้กลับเข้ามาได้ ตอนนี้ไม่ตั้งก็ได้ ไปตั้งทีหลังในหน้าเพิ่มเติม" />
            </p>
            <div className="mt-[8px]">
              <Button kind="secondary" size="md" icon={KeyRound} label="ตั้งรหัสผ่านเลย" onClick={() => setSheet(true)} />
            </div>
          </Banner>
        )}
      </div>

      <SetPasswordSheet
        open={sheet}
        onClose={() => setSheet(false)}
        onDone={() => setSheet(false)}
        // Set: the button that opened it is gone, so focus goes to the line that says so.
        finalFocus={() => done.current ?? undefined}
      />

      {ios && !standalone && (
        <p className="mt-[16px] text-secondary text-sub">
          <Phrases text='ติดตั้งแอปทีหลังได้ แล้วกด "มีบัญชีอยู่แล้ว" ในแอป จากนั้นกดอนุญาตจากที่นี่' />
        </p>
      )}
    </AuthScreen>
  );
}
