import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer';
import { Button } from './Button';

type Focus = () => HTMLElement | null | undefined;

/**
 * A sheet from the bottom over the page (Figma แผน 3 · Sheet ตั้งรหัสผ่าน): a dim, a grabber, the title
 * with ✕, then `children`. UI SDK's Drawer owns the behaviour: the focus trap, Escape, a press on the
 * dim, the swipe down, the inert page and riding up on the on-screen keyboard. Controlled: `onClose`
 * is every way out (✕, Escape, the dim, a swipe). While `busy` none of them closes it and ✕ is off,
 * so a save in flight is never left without its answer. As wide as the app's column (560 px).
 */
export function BottomSheet({
  open,
  onClose,
  title,
  busy = false,
  driver,
  initialFocus,
  finalFocus,
  children,
}: {
  open: boolean;
  onClose(): void;
  title: string;
  busy?: boolean;
  /** Use pointer for sheets whose height changes during validation or keyboard entry. */
  driver?: 'auto' | 'pointer';
  initialFocus?: Focus;
  /** Where focus goes once it has closed (default: back to what opened it). */
  finalFocus?: Focus;
  children: ReactNode;
}) {
  return (
    <Drawer
      open={open}
      driver={driver}
      dismissible={!busy}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DrawerBackdrop className="fixed inset-0 bg-black/30" />
      <DrawerContent
        initialFocus={initialFocus}
        finalFocus={finalFocus}
        // The bottom safe area is for the home indicator; the keyboard covers it while it is up.
        className="mx-auto flex w-full max-w-[560px] flex-col gap-[16px] rounded-t-[28px] bg-bg px-[16px] pt-[8px] pb-[calc(env(safe-area-inset-bottom)_+_16px)] text-ink shadow-[0_-4px_24px_rgb(0_0_0/0.12)] outline-none in-data-keyboard:pb-[16px]"
      >
        <div aria-hidden className="mx-auto h-[5px] w-[36px] shrink-0 rounded-full bg-sub/40" />
        <div className="flex items-center justify-between gap-[12px]">
          <DrawerTitle className="text-title font-bold">{title}</DrawerTitle>
          <Button kind="secondary" size="md" iconOnly icon={X} label="ปิด" disabled={busy} onClick={onClose} />
        </div>
        {children}
      </DrawerContent>
    </Drawer>
  );
}
