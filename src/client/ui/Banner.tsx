import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * A strip on `attention` (spec 10.1): offline, can't connect, the password nudge. Not glass.
 * The words (`children`) lead; `action` (a `Button size="sm"`) sits at the trailing edge.
 * A status region, so one that appears while the page is open is read out.
 * `compact` is the one-line strip for a short screen or a large text size (F16): 8 px top and bottom.
 */
export function Banner({ icon: Icon, children, action, compact = false }: { icon?: LucideIcon; children: ReactNode; action?: ReactNode; compact?: boolean }) {
  return (
    <div
      role="status"
      className={`flex items-center gap-[12px] rounded-[16px] bg-attention px-[16px] text-secondary text-ink ${compact ? 'py-[8px]' : 'py-[12px]'}`}
    >
      {Icon && <Icon aria-hidden className="size-5 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
      {action && <div className="flex shrink-0 items-center gap-[8px]">{action}</div>}
    </div>
  );
}
