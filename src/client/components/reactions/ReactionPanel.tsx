import { ArrowLeft, Replace, SmilePlus, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { SURFACE_CARD } from '@/components/liquid-glass/glass-popup';
import { grouped, EMPTY } from '../../lib/reactions';
import type { LocalMessage } from '../../store';
import { Avatar } from '../../ui/Avatar';
import { BottomSheet } from '../../ui/BottomSheet';
import { Button, FOCUS_RING } from '../../ui/Button';
import { useLayout } from '../../ui/layout';
import { useReactions, type Panel } from './ReactionContext';

const Picker = lazy(() => import('./EmojiPicker'));
const chip = 'flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1 rounded-full px-3 text-secondary font-bold ' + FOCUS_RING;

function restoreFocus(target: HTMLElement | null | undefined) {
  if (!target) return;
  target.dataset.restoring = '1';
  target.focus({preventScroll:true});
  delete target.dataset.restoring;
}

export default function ReactionPanel({ panel, message, onClose }: {
  panel: Panel; message: LocalMessage; onClose(): void;
}) {
  const c = useReactions()!;
  const desktop = useLayout() !== 'narrow';
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState(panel.filter);
  const picker = panel.picker || (picking && c.writable);
  const items = message.reactions?.items ?? EMPTY;
  const groups = grouped(items);
  const selected = filter && groups.has(filter) ? filter : null;
  const mine = items.find(r => r.userId === c.me);
  const visible = selected ? groups.get(selected)! : items;
  const others = visible.filter(r => r.userId !== c.me);
  const showMine = mine && (!selected || mine.emoji === selected);
  const filters = useRef<HTMLDivElement>(null);
  const focusedRemove = useRef<string | null>(null);
  const anchor = () => panel.anchor.isConnected ? panel.anchor : document.getElementById('msg-' + message.id)?.querySelector<HTMLElement>('[data-msg-id]');
  const close = () => {
    onClose();
    if (desktop && !panel.hover) {
      restoreFocus(anchor());
    }
  };
  const wasPicking = useRef(false);
  useLayoutEffect(() => {
    if (picker) {
      wasPicking.current = true;
      return;
    }
    if (!items.length || (panel.hover && (!selected || !panel.anchor.isConnected))) {
      close();
      return;
    }
    if (wasPicking.current || (focusedRemove.current && (!showMine || !c.writable || mine.emoji !== focusedRemove.current))) {
      filters.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({preventScroll:true});
      focusedRemove.current = null;
      wasPicking.current = false;
    }
  });
  const previous = useRef(panel);
  useEffect(() => {
    if (previous.current !== panel) {
      previous.current = panel;
      setFilter(panel.filter);
      setPicking(false);
    } else if (!selected && filter) setFilter(null);
    if (!c.writable) setPicking(false);
  }, [panel, selected, filter, c.writable]);

  const back = picking && !panel.picker && items.length ? () => setPicking(false) : undefined;
  const title = picker ? 'เลือกอีโมจิ' : 'รีแอคชัน';
  const content = (
    <>
      {!panel.picker && <div hidden={picker}>
        <div ref={filters} className="flex gap-1 overflow-x-auto overscroll-contain p-1" role="group" aria-label="กรองตามอีโมจิ">
          {[null, ...groups.keys()].map(e =>
            <button key={e ?? 'all'} type="button" aria-pressed={selected === e}
              className={chip + (selected === e ? ' bg-primary text-on-primary' : ' bg-chip text-ink')}
              onClick={() => setFilter(e)}>
              {e ?? 'ทั้งหมด'}{e && <span className="text-caption">{groups.get(e)!.length}</span>}
            </button>)}
        </div>
        {showMine && (
          <section className="mx-1 mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line py-3">
            <h3 className="text-secondary font-bold">รีแอคชันของคุณ</h3>
            <div className="inline-flex items-center gap-1 rounded-full bg-field/70 pl-3 text-ink shadow-xs ring-1 ring-inset ring-ink/20 backdrop-blur-md">
              <span className="py-1 pr-1 text-[21px]">{mine.emoji}</span>
              {message.editedAt !== null && mine.at < message.editedAt && <span className="text-caption text-sub">ก่อนแก้ไข</span>}
              {c.writable ? (
                <button type="button" aria-label={`ถอนรีแอคชัน ${mine.emoji} ของคุณ`}
                  className={`grid size-[44px] cursor-pointer place-items-center rounded-full text-sub hover:bg-chip hover:text-ink ${FOCUS_RING}`}
                  onFocus={() => { focusedRemove.current = mine.emoji; }}
                  onBlur={() => { focusedRemove.current = null; }}
                  onClick={() => c.remove(message, mine.emoji)}>
                  <X size={18} aria-hidden />
                </button>
              ) : <span className="w-1" />}
            </div>
          </section>
        )}
        {others.length > 0 && <ul className={`mx-1 ${showMine ? "" : "mt-2"} max-h-[42dvh] divide-y divide-line overflow-y-auto overscroll-contain border-t border-line`}>
          {others.map(r => (
            <li key={r.userId} className="flex items-center gap-3 py-3">
              <Avatar name={c.peer} size={40} avatarId={c.avatarId} />
              <span className="min-w-0 flex-1 text-body font-bold break-words">{c.peer || 'สมาชิก'}</span>
              {message.editedAt !== null && r.at < message.editedAt && <span className="text-caption text-sub">ก่อนแก้ไข</span>}
              <span className="text-[21px]">{r.emoji}</span>
            </li>
          ))}
        </ul>}
        {c.writable && <div className="pt-2">
          <Button full size="md" kind="ghost" className="bg-chip hover:bg-ink/15" icon={mine ? Replace : SmilePlus}
            label={mine ? 'เปลี่ยนรีแอคชัน' : 'เพิ่มรีแอคชัน'} onClick={() => setPicking(true)} />
        </div>}
      </div>}
      {picker && <Suspense fallback={<p role="status" className="p-6 text-center text-sub">กำลังโหลดอีโมจิ…</p>}>
        <Picker message={message} onDone={back ?? close} />
      </Suspense>}
    </>
  );
  if (panel.hover) {
    const names = visible.map(r => r.userId === c.me ? 'คุณ' : c.peer || 'สมาชิก');
    return (
      <DesktopPanel panel={panel} title={title} onClose={onClose} picker={false} anchor={anchor}>
        <div className="rounded-2xl bg-primary px-3 py-2 text-secondary text-on-primary shadow-md">
          {selected} {names.join(' · ')}
        </div>
      </DesktopPanel>
    );
  }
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
      if (!back && !panel.hover) restoreFocus(returnTo.current());
    };
    restore.current = close;
    const inside = (e: Event) => e.target instanceof Node && (source.contains(e.target) || el.contains(e.target));
    const outside = (e: Event) => { if (!inside(e)) onClose(); };
    const move = (e: PointerEvent) => {
      if (!panel.hover || picker || document.activeElement === source) return;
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
      } else if (panel.hover && e.key === 'Tab') {
        onClose();
      } else if (e.key === 'Tab' && el.contains(e.target as Node)) {
        const targets = el.querySelectorAll<HTMLElement>('button:enabled:not([hidden] *), input:enabled:not([hidden] *)');
        const first = targets[0], last = targets[targets.length - 1];
        if (first && last && (e.shiftKey ? e.target === first : e.target === last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
    };
    if (!panel.hover && !el.contains(document.activeElement)) {
      (el.querySelector<HTMLElement>('[aria-pressed="true"]:not([hidden] *)') ?? el).focus({preventScroll:true});
    }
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
  if (panel.hover) return createPortal(
    <div ref={ref} role="tooltip" className="fixed z-50 max-w-[min(280px,90vw)] break-words">{children}</div>,
    document.body,
  );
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
