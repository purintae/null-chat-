import { ArrowDown, RefreshCw } from 'lucide-react';
import type { MouseEvent } from 'react';
import { countLabel } from '../../lib/format';
import { SKELETON_BUBBLES } from '../../lib/room';
import { Button } from '../../ui/Button';

/** The room loading (spec 12, Figma D18): bubble shapes in `bubble/peer` and `chip`; they pulse only with motion allowed. */
export function RoomSkeleton() {
  return (
    <div className="flex flex-col gap-[10px] pt-[8px]">
      <span role="status" className="sr-only">
        กำลังโหลดข้อความ
      </span>
      {SKELETON_BUBBLES.map((b, i) => (
        <div
          key={i}
          aria-hidden
          style={{ width: b.width }}
          className={`max-w-[75%] rounded-[20px] motion-safe:animate-pulse ${b.mine ? 'self-end bg-chip' : 'self-start bg-bubble-peer'} ${b.lines === 2 ? 'h-[64px]' : 'h-[44px]'}`}
        />
      ))}
    </div>
  );
}

/** The room's messages could not load (spec 12, Figma D19): what happened, what to do, and a retry. No "Error". */
export function RoomLoadError({ onRetry }: { onRetry(): unknown }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-6 text-center">
      <h2 className="text-title font-bold text-ink">โหลดข้อความไม่สำเร็จ</h2>
      <p className="mt-2 text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
      <div className="mt-[20px]">
        <Button kind="secondary" size="md" icon={RefreshCw} label="ลองใหม่" onClick={onRetry} />
      </div>
    </div>
  );
}

/**
 * Back to the latest message (spec 7.2): a small glass button over the composer, once the reader is
 * a screen or more above the end, with how many new messages came meanwhile (a token pill, since
 * GlassBadge does not carry numbers).
 */
export function ScrollDownButton({ count, onClick }: { count: number; onClick(event: MouseEvent<HTMLElement>): void }) {
  const label = count > 0 ? `เลื่อนลงล่างสุด มีข้อความใหม่ ${count} ข้อความ` : 'เลื่อนลงล่างสุด';
  return (
    <div className="relative">
      <Button kind="secondary" size="sm" iconOnly icon={ArrowDown} label={label} onClick={onClick} />
      {count > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute -top-[6px] -right-[6px] min-w-[18px] rounded-full bg-primary px-[5px] text-center text-meta leading-[18px] font-bold text-on-primary"
        >
          {countLabel(count)}
        </span>
      )}
    </div>
  );
}
