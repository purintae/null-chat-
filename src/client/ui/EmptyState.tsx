import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * An empty list (spec 12, Figma D13–D15): a bare 32 px line icon in `sub` (no box behind it,
 * spec 10.4), a 20 Bold title (an h2 under the tab's h1), 15 body and the buttons, if any.
 */
export function EmptyState({ icon: Icon, title, body, actions }: { icon: LucideIcon; title: string; body: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-8 py-12 text-center">
      <Icon aria-hidden className="size-8 text-sub" />
      <h2 className="mt-4 text-title font-bold text-ink">{title}</h2>
      <p className="mt-1 max-w-[20rem] text-secondary text-sub">{body}</p>
      {actions && <div className="mt-6 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}
