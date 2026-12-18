import { ArrowLeft, SmilePlus, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { SURFACE_CARD } from '@/components/liquid-glass/glass-popup';
import { grouped, EMPTY } from '../../lib/reactions';
import type { LocalMessage } from '../../store';
import { BottomSheet } from '../../ui/BottomSheet';
import { Button, FOCUS_RING } from '../../ui/Button';
import { useLayout } from '../../ui/layout';
import { useReactions, type Panel } from './ReactionContext';

const Picker = lazy(() => import('./EmojiPicker'));
const chip = 'flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1 rounded-full px-3 text-secondary font-bold ' + FOCUS_RING;

export default function ReactionPanel({ panel, message, onClose }: {
  panel: Panel; message: LocalMessage; onClose(): void;
}) {
  const c = useReactions()!;
  const desktop = useLayout() !== 'narrow';
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState(panel.filter);
  const picker = panel.picker || (picking && c.writable);
  const items = message.reactions?.items ?? EMPTY;
  // Removing the last emoji dismisses the list, but the picker stays open for more choices.
  useEffect(() => {
    if (!picker && !items.length) onClose();
  }, [picker, items.length, onClose]);
  const groups = grouped(items);
  const selected = filter && groups.has(filter) ? filter : null;
  const byUser = new Map<string, typeof items>();
  for (const r of selected ? groups.get(selected)! : items) {
    const list = byUser.get(r.userId) ?? [];
    list.push(r);
    byUser.set(r.userId, list);
  }
  const anchor = () => panel.anchor.isConnected ? panel.anchor : document.getElementById('msg-' + message.id)?.querySelector<HTMLElement>('[data-msg-id]');
  const previous = useRef(panel);
  useEffect(() => {
    if (previous.current !== panel) {
      previous.current = panel;
      setFilter(panel.filter);
      setPicking(false);
    } else if (!selected && filter) setFilter(null);
  }, [panel, selected, filter]);

  const back = picking && !panel.picker && items.length ? () => setPicking(false) : undefined;
  const title = picker ? 'เลือกอีโมจิ' : 'รีแอคชัน';
  const content = (
    <>
      {!panel.picker && <div hidden={picker}>
        <div className="flex gap-1 overflow-x-auto overscroll-contain p-1" role="group" aria-label="กรองตามอีโมจิ">
          {[null, ...groups.keys()].map(e =>
            <button key={e ?? 'all'} type="button" aria-pressed={selected === e}
              className={chip + (selected === e ? ' bg-primary text-on-primary' : ' bg-chip text-ink')}
              onClick={() => setFilter(e)}>
              {e ?? 'ทั้งหมด'}{e && groups.get(e)!.length > 1 && groups.get(e)!.length}
            </button>)}
        </div>
        <ul className="max-h-[42dvh] overflow-y-auto overscroll-contain divide-y divide-line">
          {Array.from(byUser, ([userId, entries]) => (
            <li key={userId} className="flex items-start justify-between gap-3 px-2 py-3">
              <span className="min-w-0 text-body font-bold break-words">{userId === c.me ? 'คุณ' : c.peer || 'สมาชิก'}</span>
              <div className="flex max-w-[65%] flex-wrap justify-end gap-2">
                {entries.map(r => <span key={r.emoji} className="inline-flex items-center gap-1">
                  {r.emoji}
                  {message.editedAt !== null && r.at < message.editedAt && <span className="text-caption text-sub">ก่อนแก้ไข</span>}
                </span>)}
              </div>
            </li>
          ))}
        </ul>
        {c.writable && <div className="pt-2">
          <Button full size="md" kind="secondary" icon={SmilePlus} label="เพิ่มรีแอคชัน" onClick={() => setPicking(true)} />
        </div>}
      </div>}
      {picker && <Suspense fallback={<p role="status" className="p-6 text-center text-sub">กำลังโหลดอีโมจิ…</p>}>
        <Picker message={message} />
      </Suspense>}
    </>
  );
  return desktop ? (
    <DesktopPanel panel={panel} title={title} back={back} onClose={onClose} picker={picker} anchor={anchor}>
      {content}
    </DesktopPanel>
  ) : (
    <BottomSheet open title={title} onClose={back ?? onClose} onBack={back} finalFocus={anchor}>
      {content}
    </BottomSheet>
  );
}

/** Anchored outside the clipped timeline. Hover may cross the gap without stealing keyboard focus. */
function DesktopPanel({panel, children, title, picker, back, onClose, anchor}: {
  panel: Panel; children: ReactNode; title: string; picker: boolean; back?: () => void;
  onClose(): void; anchor(): HTMLElement | null | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const lastRect = useRef<DOMRect | null>(null);
  const restore = useRef(onClose);
  const dismiss = useRef(onClose);
  const returnTo = useRef(anchor);
  dismiss.current = back ?? onClose;
  returnTo.current = anchor;
  useLayoutEffect(() => {
    const el = ref.current!;
    const source = panel.anchor;
    const position = () => {
      const rect = source.isConnected ? source.getBoundingClientRect() : lastRect.current ?? returnTo.current()?.getBoundingClientRect();
      if (!rect) return;
      lastRect.current = rect;
      const below = rect.bottom + 6;
      const y = below + el.offsetHeight < innerHeight - 10 ? below : rect.top - el.offsetHeight - 6;
      el.style.top = Math.max(10, Math.min(y, innerHeight - el.offsetHeight - 10)) + 'px';
      el.style.left = Math.max(10, Math.min(rect.x + rect.width / 2 - el.offsetWidth / 2, innerWidth - el.offsetWidth - 10)) + 'px';
    };
    position();
    const resize = new ResizeObserver(position);
    resize.observe(el);
    document.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    return () => {
      resize.disconnect();
      document.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
    };
  }, [panel]);
  useEffect(() => {
    const el = ref.current!;
    const source = panel.anchor;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const close = () => {
      dismiss.current();
      if (back) return;
      const target = returnTo.current();
      if (target) {
        target.dataset.restoring = '1';
        target.focus({preventScroll:true});
        delete target.dataset.restoring;
      }
    };
    restore.current = close;
    const inside = (e: Event) => e.target instanceof Node && (source.contains(e.target) || el.contains(e.target));
    const outside = (e: Event) => { if (!inside(e)) onClose(); };
    const move = (e: PointerEvent) => {
      if (!panel.hover || picker || el.contains(document.activeElement)) return;
      if (inside(e)) {
        clearTimeout(timer);
        timer = undefined;
      } else timer ??= setTimeout(onClose, 220);
    };
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'Tab' && e.target === source && !e.shiftKey) {
        e.preventDefault();
        el.querySelector<HTMLElement>('button')?.focus();
      }
    };
    if (picker || (!panel.hover && panel.filter === null)) el.focus({preventScroll:true});
    document.addEventListener('keydown', keys, true);
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', keys, true);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [panel, picker, !!back]);
  return createPortal(
    <div ref={ref} role="dialog" aria-label={title} tabIndex={-1}
      className="fixed z-50 w-[352px] max-w-[calc(100vw-20px)] outline-none">
      <GlassCard {...SURFACE_CARD} className="max-h-[calc(100dvh-20px)] overflow-y-auto! rounded-[24px] p-3 text-ink">
        <div className="mb-2 flex items-center gap-2">
          {back && <Button size="sm" kind="ghost" iconOnly icon={ArrowLeft} label="ย้อนกลับ" onClick={back} />}
          <h2 className="flex-1 pl-1 text-body font-bold">{title}</h2>
          <Button size="sm" kind="ghost" iconOnly icon={X} label="ปิด" onClick={() => restore.current()} />
        </div>
        {children}
      </GlassCard>
    </div>, document.body,
  );
}
