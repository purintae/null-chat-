import { Copy, SquarePlus } from 'lucide-react';
import { copyText } from '../lib/clipboard';
import { SAFARI_NOTE } from '../lib/onboarding';
import { AuthScreen } from '../ui/AuthScreen';
import { Button } from '../ui/Button';
import { Phrases } from '../ui/Phrases';
import { toast } from '../ui/toast';

/**
 * A friend's "ลิงก์ของฉัน" (`/add/:username`) opened in iPhone Safari, signed out (spec 6.3). Three
 * kinds of people land here: one with the app already on the home screen (links open in Safari, not
 * in the app) copies the username to paste in the app's friends tab; one without it installs first;
 * one who goes on in Safari signs up here and the request goes out by itself.
 * Says nothing about the account behind the username (nobody can probe which ones exist).
 */
export function AddLanding({ username, onInstall, onContinue }: { username: string; onInstall(): void; onContinue(): void }) {
  async function copy() {
    // The username is on screen and can be selected by hand if the browser refuses.
    toast((await copyText(username)) ? 'คัดลอกแล้ว' : 'คัดลอกไม่ได้ กดค้างที่ username เพื่อคัดลอกเอง');
  }

  return (
    <AuthScreen
      footer={
        <>
          <Button full icon={SquarePlus} label="ติดตั้งแอปก่อน" onClick={onInstall} />
          <div className="mt-[12px]">
            <Button kind="secondary" full label="ใช้ใน Safari ต่อ" onClick={onContinue} />
          </div>
          <p className="mt-[8px] text-center text-caption text-sub">
            <Phrases text={SAFARI_NOTE} />
          </p>
        </>
      }
    >
      <h1 className="text-caption font-bold text-sub">แอดเพื่อนใน Null[Chat]</h1>
      <p className="mt-[8px] text-title-lg font-bold text-ink select-text [overflow-wrap:anywhere]">{username}</p>
      <div className="mt-[8px]">
        <Button kind="secondary" size="md" icon={Copy} label="คัดลอก username" aria-label={`คัดลอก ${username}`} onClick={copy} />
      </div>
      <p className="mt-[12px] text-body text-ink">
        <Phrases text="มีแอปบนหน้าจอโฮมแล้ว? คัดลอก username แล้วเปิดแอป ไปที่แท็บเพื่อน กด + แล้ววางในช่องเพิ่มเพื่อน" />
      </p>
    </AuthScreen>
  );
}
