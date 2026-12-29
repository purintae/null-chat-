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
 * In the composer's place while the rooms list failed to load and this room is not in it yet: what
 * happened and a retry (spec 12), on the same `surface` sheet as the closed-room bar. The words are a
 * status region, so they are read out when they take the field's place.
 */
export function RoomInfoError({ onRetry }: { onRetry(): unknown }) {
  return (
    <div className="flex items-center gap-[12px] rounded-[20px] bg-surface py-[8px] pr-[8px] pl-[16px]">
      <p role="status" className="min-w-0 flex-1 text-secondary text-ink">
        โหลดข้อมูลห้องไม่สำเร็จ
      </p>
      <Button kind="secondary" size="md" icon={RefreshCw} label="ลองใหม่" onClick={onRetry} />
    </div>
  );
}

/**
 * Back to the latest message (spec 7.2): a small glass button over the composer, once the reader is
 * a screen or more above the end, with how many new messages came meanwhile (a token pill, since
 * GlassBadge does not carry numbers). In an older stretch of the room (`old`) the end of the list is not
 * the end of the room: there it is always on, and says in words where it goes.
 */
export function ScrollDownButton({ count, old, onClick }: { count: number; old: boolean; onClick(event: MouseEvent<HTMLElement>): void }) {
  const words = old ? 'ไปข้อความล่าสุด' : 'เลื่อนลงล่างสุด';
  const label = count > 0 ? `${words} มีข้อความใหม่ ${count} ข้อความ` : words;
  return (
    <div className="relative">
      {old ? (
        <Button kind="secondary" size="md" icon={ArrowDown} label={words} aria-label={label} onClick={onClick} className="min-h-[44px]" />
      ) : (
        <Button kind="secondary" size="sm" iconOnly icon={ArrowDown} label={label} onClick={onClick} />
      )}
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
