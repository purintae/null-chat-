import { Upload } from 'lucide-react';

/**
 * The frame that shows while files are dragged over a room (desktop spec 7.4, Figma C5). A visual hint only:
 * it takes no pointer events (so the drag's enter and leave stay with the room) and no focus.
 * Place it in a positioned parent; it sits 16 px inside it, below the header (`--bar-top`).
 */
export function DropOverlay({ name }: { name: string }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-[16px] bottom-[16px] z-20 flex flex-col items-center justify-center gap-[8px] rounded-[24px] border-2 border-dashed border-ink bg-bg/94 text-center"
      style={{ top: 'calc(var(--bar-top, 0px) + var(--vv-top, 0px) + 16px)' }}
    >
      <Upload className="size-[32px] text-ink" />
      <p className="text-[17px] font-semibold text-ink">วางไฟล์เพื่อส่งให้ {name}</p>
      <p className="text-[14px] text-sub">ไฟล์ละไม่เกิน 100 MB</p>
    </div>
  );
}
