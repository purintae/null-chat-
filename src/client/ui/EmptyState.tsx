import type { LucideIcon } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';

/**
 * An empty list (spec 12, Figma D13–D15): a bare 32 px line icon in `sub` (no box behind it,
 * spec 10.4), a 20 Bold title (an h2 under the tab's h1), 15 body and the buttons, if any.
 */
export function EmptyState({ icon: Icon, title, body, actions }: { icon: LucideIcon; title: string; body: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-[32px] py-[48px] text-center">
      <Icon aria-hidden className="size-8 text-sub" />
      <h2 className="mt-[16px] text-title font-bold text-ink">{title}</h2>
      {/* Thai lines break between the copy's space-separated phrases only (the browser would also
          break inside a phrase, leaving a one-word line), balanced across the lines. */}
      <p className="mt-[4px] max-w-[20rem] text-secondary text-balance text-sub">
        {body.split(' ').map((phrase, i) => (
          <Fragment key={i}>
            {i > 0 && ' '}
            <span className="whitespace-nowrap">{phrase}</span>
          </Fragment>
        ))}
      </p>
      {actions && <div className="mt-[24px] flex flex-wrap justify-center gap-[8px]">{actions}</div>}
    </div>
  );
}
