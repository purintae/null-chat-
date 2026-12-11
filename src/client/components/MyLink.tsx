import { Copy, Share } from 'lucide-react';
import { useId } from 'react';
import { copyText } from '../lib/clipboard';
import { shareMyLink } from '../lib/share';
import { useSession } from '../session';
import { Button } from '../ui/Button';
import { Phrases } from '../ui/Phrases';
import { toast } from '../ui/toast';

/** A block's heading on a page (Figma 06): 13 Bold `sub`. */
export const SECTION_TITLE = 'text-caption font-bold text-sub';

/**
 * "ลิงก์ของฉัน" (spec 6.3, 6.5, Figma 06): my username, large, and the two ways to hand it out,
 * the share sheet or a copy. On "เพิ่มเพื่อน" and on my profile page.
 */
export function MyLink() {
  const { me } = useSession();
  const id = useId();

  async function share() {
    // 'failed' is also a cancelled share sheet: stay quiet then.
    if ((await shareMyLink(me.username, location.origin, navigator)) === 'copied') toast('คัดลอกแล้ว');
  }

  async function copyLink() {
    // The username is on screen and can be selected by hand if the browser refuses.
    toast((await copyText(`${location.origin}/add/${me.username}`)) ? 'คัดลอกแล้ว' : 'คัดลอกไม่ได้ กดค้างที่ username เพื่อคัดลอกเอง');
  }

  return (
    <section aria-labelledby={id} className="px-[16px] pt-[16px] pb-[8px]">
      <h2 id={id} className={SECTION_TITLE}>
        ลิงก์ของฉัน
      </h2>
      <p className="mt-[8px] text-title-lg font-bold text-ink select-text [overflow-wrap:anywhere]">{me.username}</p>
      <p className="mt-[8px] text-caption text-sub">
        <Phrases text="ส่ง username หรือลิงก์นี้ให้เพื่อน เพื่อนวางในแอปได้ทั้งสองแบบ" />
      </p>
      <div className="mt-[12px] flex flex-wrap gap-[8px]">
        <Button icon={Share} label="แชร์ลิงก์" onClick={share} />
        <Button kind="secondary" icon={Copy} label="คัดลอก" onClick={copyLink} />
      </div>
    </section>
  );
}
