import { GlassScope } from './GlassScope';
import { ArrowLeft, X } from 'lucide-react';
import { useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer';
import { Button } from './Button';
import { InWayIn } from './inWayIn';

type Focus = () => HTMLElement | null | undefined;

/**
 * The sheet around what it holds, to give the focus to when no control should have it: a screen reader says its
 * title. Never something as tall as the content: UI SDK brings the end of what has the focus into view, and a long
 * list would open at its end.
 */
export const sheetOf = (inside: HTMLElement | null): HTMLElement | null => inside?.closest<HTMLElement>('[role="dialog"]') ?? null;

/**
 * A sheet from the bottom over the page (Figma แผน 3 · Sheet ตั้งรหัสผ่าน): a dim, a grabber, the title
 * with ✕, then `children`. UI SDK's Drawer owns the behaviour: the focus trap, Escape, a press on the
 * dim, the swipe down, the inert page and riding up on the on-screen keyboard. Controlled: `onClose`
 * is every way out (✕, Escape, the dim, a swipe). While `busy` none of them closes it and ✕ is off,
 * so a save in flight is never left without its answer. As wide as the app's column (560 px).
 * Opened from a way-in screen on a computer, a centred dialog (`InWayIn`).
 */
export function BottomSheet({
  open,
  onClose,
  title,
  busy = false,
  onClosed,
  onBack,
  initialFocus,
  finalFocus,
  children,
}: {
  open: boolean;
  onClose(): void;
  title: string;
  busy?: boolean;
  onClosed?(): void;
  onBack?(): void;
  initialFocus?: Focus;
  /** Where focus goes once it has closed (default: back to what opened it). */
  finalFocus?: Focus;
  children: ReactNode;
}) {
  // A drawer mounted already open skips its entrance. Start closed even on a direct route.
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);
  const wayIn = useContext(InWayIn);

  return (
    <Drawer
      open={mounted && open}
      driver="pointer"
      physics={{ response: open ? 0.24 : 0.18, dampingRatio: 0.96 }}
      onOpenChangeComplete={(shown) => {
        if (!shown && !open) onClosed?.();
      }}
      dismissible={!busy}
      onOpenChange={(next) => {
        if (!next && open) onClose();
      }}
    >
      <DrawerBackdrop className="fixed inset-0 bg-black/30" />
      <DrawerContent
        initialFocus={initialFocus}
        finalFocus={finalFocus}
        data-way-in={wayIn ? '' : undefined}
        // The bottom safe area is for the home indicator; the keyboard covers it while it is up.
        className="mx-auto flex max-h-[calc(100%_-_16px_-_env(safe-area-inset-top))] w-full max-w-[560px] flex-col gap-[16px] rounded-t-[28px] bg-bg px-[16px] pt-[8px] pb-[calc(env(safe-area-inset-bottom)_+_16px)] text-ink shadow-[0_-4px_24px_rgb(0_0_0/0.12)] outline-none in-data-keyboard:pb-[16px]"
      >
        <GlassScope>
          <div aria-hidden data-grabber className="mx-auto h-[5px] w-[36px] shrink-0 rounded-full bg-sub/40" />
          <div className="flex shrink-0 items-center justify-between gap-[12px]">
            {onBack && <Button kind="ghost" size="md" iconOnly icon={ArrowLeft} label="ย้อนกลับ" disabled={busy || !open} onClick={onBack} />}
            <DrawerTitle className="min-w-0 flex-1 text-title font-bold">{title}</DrawerTitle>
            <Button kind="secondary" size="md" iconOnly icon={X} label="ปิด" disabled={busy || !open} onClick={onClose} />
          </div>
          {/* Keep the header fixed. Clip glass canvases before they create phantom scroll range. */}
          <div className="-mx-1 -mt-[8px] -mb-1 min-h-0 overflow-y-auto overscroll-contain">
            <div className="overflow-clip px-1 pt-[8px] pb-1">{children}</div>
          </div>
        </GlassScope>
      </DrawerContent>
    </Drawer>
  );
}
