import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createLongPress, swallowReleaseClick } from '../../lib/messageActions';
import { fitPills, grouped, EMPTY } from '../../lib/reactions';
import type { LocalMessage } from '../../store';
import { useLayout } from '../../ui/layout';
import { FOCUS_RING } from '../../ui/Button';
import { useReactions } from './ReactionContext';

const pill = 'inline-flex shrink-0 items-center justify-center gap-1 rounded-full px-2 min-w-[38px] min-h-[32px] text-secondary font-bold whitespace-nowrap';
const glass = 'bg-field/70 text-ink shadow-xs ring-1 ring-inset ring-ink/15 backdrop-blur-md hover:bg-chip';

export function ReactionPills({ message, mine, tabStop }: {message: LocalMessage; mine: boolean; tabStop: boolean}) {
  const c = useReactions();
  const items = message.reactions?.items ?? EMPTY;
  const entries = useMemo(() => Array.from(grouped(items)), [items]);
  const row = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(0);
  // A 480px row can fit at most 11 targets. Measure just its leading edge, including text scaling.
  useLayoutEffect(() => {
    if (!row.current || !measure.current || !entries.length) return;
    const box = row.current;
    const probe = measure.current;
    function resize() {
      const widths = Array.from(probe.children, el => el.getBoundingClientRect().width);
      const digit = widths.pop() ?? 0;
      const overflow = widths.pop() ?? 0;
      const gap = parseFloat(getComputedStyle(box).columnGap) || 0;
      setLimit(fitPills(box.clientWidth, widths, gap, remaining =>
        overflow + digit * (String(remaining + entries.length - widths.length).length - 1)));
    }
    resize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(resize);
    observer.observe(box);
    observer.observe(probe);
    return () => observer.disconnect();
  }, [entries]);
  if (!c || !entries.length) return null;
  const hidden = entries.length - limit;
  return (
    <div ref={row} className={`relative mt-1 flex w-full max-w-[min(75%,480px)] gap-1 ${mine ? 'justify-end' : ''}`}>
      <div className="pointer-events-none invisible absolute inset-0 overflow-hidden" aria-hidden>
        <div ref={measure} className="flex w-max text-secondary font-bold tabular-nums">
          {entries.slice(0, 14).map(([emoji, list]) =>
            <span key={emoji} className={pill}><span>{emoji}</span>{list.length > 1 && list.length}</span>)}
          <span className={pill}>+8</span><span>8</span>
        </div>
      </div>
      {entries.slice(0, limit).map(([emoji, list]) => (
        <Pill key={emoji} message={message} emoji={emoji} count={list.length} tabStop={tabStop}
          selected={list.some(r => r.userId === c.me)} />
      ))}
      {hidden > 0 && <button type="button" tabIndex={tabStop ? 0 : -1} className={`${pill} ${glass} ${FOCUS_RING} cursor-pointer tabular-nums`}
        aria-label={`ดูรีแอคชันอีก ${hidden} แบบ`} aria-haspopup="dialog"
        onClick={e => c.open({id:message.id, anchor:e.currentTarget, filter:null, picker:false, hover:false})}>+{hidden}</button>}
    </div>
  );
}

function Pill({ message, emoji, count, selected, tabStop }: {
  message: LocalMessage; emoji: string; count: number; selected: boolean; tabStop: boolean;
}) {
  const c = useReactions()!;
  const desktop = useLayout() !== 'narrow';
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pointer = useRef(0);
  const long = useRef(false);
  const show = (hover: boolean) => {
    clearTimeout(timer.current);
    if (button.current) c.open({ id:message.id, anchor:button.current, filter:emoji, picker:false, hover });
  };
  const [hold] = useState(() => createLongPress({ onFire: () => {
    long.current = true;
    swallowReleaseClick(window, pointer.current);
    show(false);
  }}));
  useEffect(() => () => { clearTimeout(timer.current); hold.end(); }, [hold]);
  return (
    <button ref={button} type="button" tabIndex={tabStop ? 0 : -1}
      aria-haspopup="dialog" aria-expanded={!!button.current && !c.panel?.hover && c.panel?.anchor === button.current}
      aria-description={selected ? 'คุณเลือกแล้ว ดูรายละเอียด' : 'ดูรายละเอียด'}
      aria-label={`${emoji} ${count} คน`} data-selected={selected}
      className={`${pill} ${FOCUS_RING} touch-manipulation cursor-pointer select-none tabular-nums [-webkit-touch-callout:none] ${selected ? 'bg-chip text-ink shadow-xs ring-2 ring-inset ring-ink/65 backdrop-blur-md' : glass}`}
      onPointerEnter={e => {
        if (desktop && e.pointerType === 'mouse' && !e.buttons && (!c.panel || c.panel.hover)) {
          clearTimeout(timer.current);
          timer.current = setTimeout(() => show(true), 240);
        }
      }}
      onPointerLeave={() => { clearTimeout(timer.current); hold.end(); }}
      onFocus={e => {
        if (desktop && e.currentTarget.matches(':focus-visible') && !e.currentTarget.dataset.restoring && (!c.panel || c.panel.hover)) show(true);
      }}
      onContextMenu={e => e.preventDefault()}
      onPointerDown={e => {
        clearTimeout(timer.current);
        pointer.current = e.pointerId;
        long.current = false;
        if (e.isPrimary && e.pointerType !== 'mouse') hold.down(e.clientX, e.clientY);
      }}
      onPointerMove={e => hold.move(e.clientX, e.clientY)}
      onPointerUp={() => hold.end()} onPointerCancel={() => hold.end()}
      onClick={e => {
        if (long.current && e.detail) return;
        show(false);
      }}
    ><span>{emoji}</span>{count > 1 && count}</button>
  );
}
