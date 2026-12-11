import { useId, type ReactNode } from 'react';
import { Phrases } from './Phrases';

/**
 * A grouped list (spec 10.3, Figma 05 and 07): the heading (13 Bold `sub`) over one `surface`
 * block, 16 px corners, `line` between the rows, and an optional note under it. The rows go in
 * as `<li>`s (ListRow, SwitchRow). `className` places the group on the page (its top space).
 */
export function ListGroup({ title, note, className = '', children }: { title?: string; note?: string; className?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={title ? id : undefined} className={`px-[16px] ${className}`}>
      {title && (
        <h2 id={id} className="pb-[8px] text-caption font-bold text-sub">
          {title}
        </h2>
      )}
      <ul className="divide-y divide-line overflow-hidden rounded-[16px] bg-surface">{children}</ul>
      {note && (
        <p className="mt-[8px] text-caption text-sub">
          <Phrases text={note} />
        </p>
      )}
    </section>
  );
}
