import { LoaderCircle, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ConnBanner } from '../lib/connection';
import { useSession } from '../session';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Phrases } from '../ui/Phrases';
import { useConnBanner } from '../useConnBanner';

/** A quiet retry has already failed. The cached content remains usable. */
export function RefreshNotice({ onRetry }: { onRetry(): Promise<void> }) {
  return (
    <Banner action={<Button kind="secondary" size="sm" label="ลองใหม่" onClick={onRetry} />}>
      <Phrases text="โหลดข้อมูลแชทล่าสุดไม่ได้" />
    </Banner>
  );
}

/**
 * The connection notice under a header (spec 12, Figma D16/D17), one at a time: offline, then
 * can't connect (with retry), then "connecting" (after 1 s, so it doesn't flash). Each is its own
 * status region (Banner is one already). `notice` is null while the socket is fine, so a bar that
 * holds it keeps its height. The chats list says offline briefly; the room says what still works.
 */
export function useConnectionNotice(offlineText: string): { banner: ConnBanner; notice: ReactNode } {
  const banner = useConnBanner();
  const { reconnect } = useSession();
  let notice: ReactNode = null;
  if (banner === 'connecting') {
    notice = (
      <p role="status" className="flex items-center justify-center gap-2 text-caption text-sub">
        <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
        กำลังเชื่อมต่อ…
      </p>
    );
  } else if (banner === 'failed') {
    notice = (
      <Banner action={<Button kind="secondary" size="sm" label="ลองใหม่" onClick={reconnect} />}>
        <Phrases text="เชื่อมต่อกับเซิร์ฟเวอร์ไม่ได้ ข้อความใหม่อาจยังไม่ขึ้น" />
      </Banner>
    );
  } else if (banner === 'offline') {
    notice = (
      <Banner icon={WifiOff}>
        <Phrases text={offlineText} />
      </Banner>
    );
  }
  return { banner, notice };
}
