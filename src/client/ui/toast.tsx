import { GlassToast, GlassToastAction, GlassToastClose, GlassToastDescription, GlassToastTitle, GlassToaster } from '@/components/liquid-glass/glass-toast';

export { toast } from '@/components/liquid-glass/glass-toast';

/**
 * The page's one toaster (GlassToaster, spec 11.1): top centre, Thai words on the open list's
 * buttons. Each toast is the kit's own layout, with the token focus ring on its buttons (the kit's own
 * never shows: its `outline-none` sets the outline style to none under Tailwind v4).
 * Use `toast('คัดลอกแล้ว')`, or `toast(title, { action: { label: 'ลองใหม่', onAction } })`.
 */
export function AppToaster() {
  return (
    <GlassToaster side="top" align="center" aria-label="แจ้งเตือนในแอป" labels={{ less: 'ย่อ', clear: 'ล้าง' }}>
      {(item) => (
        <GlassToast>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
            <GlassToastTitle />
            <GlassToastDescription />
          </div>
          {item.cancel && (
            <GlassToastClose action={item.cancel.onCancel} className="focus-visible:outline-solid focus-visible:outline-ink!">
              {item.cancel.label}
            </GlassToastClose>
          )}
          <GlassToastAction className="focus-visible:outline-solid focus-visible:outline-ink!" />
        </GlassToast>
      )}
    </GlassToaster>
  );
}
