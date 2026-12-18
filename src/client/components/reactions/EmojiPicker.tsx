import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import categories from 'unicode-emoji-json/data-by-group.json';
import { EMPTY, recentEmoji } from '../../lib/reactions';
import type { LocalMessage } from '../../store';
import { FOCUS_RING } from '../../ui/Button';
import { useReactions } from './ReactionContext';

const names: Record<string, string> = {
  smileys_emotion: 'หน้ายิ้มและอารมณ์', people_body: 'คนและท่าทาง', animals_nature: 'สัตว์และธรรมชาติ',
  food_drink: 'อาหารและเครื่องดื่ม', travel_places: 'สถานที่และการเดินทาง', activities: 'กิจกรรม',
  objects: 'สิ่งของ', symbols: 'สัญลักษณ์', flags: 'ธง',
};
const labels = new Map(categories.flatMap(group => group.emojis.map(e => [e.emoji, e.name] as const)));

export default function EmojiPicker({message, onDone}: {message: LocalMessage; onDone(): void}) {
  const c = useReactions()!;
  const selected = new Set((message.reactions?.items ?? EMPTY).filter(r => r.userId === c.me).map(r => r.emoji));
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closing.current), []);
  function choose(button: HTMLButtonElement, emoji: string) {
    if (closing.current) return;
    if (!selected.has(emoji)) {
      c.select(message, emoji);
      onDone();
      return;
    }
    // Same choice gives feedback without a write, including results from search.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      button.classList.add('outline-2', 'outline-ink');
    } else {
      button.animate?.([{scale:'1'}, {scale:'1.16'}, {scale:'1'}], {duration:150});
    }
    closing.current = setTimeout(onDone, 150);
  }
  const [recent] = useState(() => recentEmoji(c.me));
  const [query, setQuery] = useState('');
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return categories.map(g => ({
      title: names[g.slug] ?? g.name,
      items: g.emojis.filter(e => !q || e.name.includes(q) || e.emoji === q || names[g.slug]?.includes(q)).map(e => e.emoji),
    })).filter(group => group.items.length);
  }, [query]);
  function section(title: string, list: string[]) {
    return list.length ? (
      <section key={title} aria-label={title} className="mb-3 [content-visibility:auto]">
        <h3 className="px-1 pb-1 text-caption font-bold text-sub">{title}</h3>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(40px,1fr))] gap-y-1 p-1">
          {list.map(emoji => (
            <button type="button" key={emoji} aria-label={emoji} title={labels.get(emoji)} aria-pressed={selected.has(emoji)}
              className={`flex min-h-[42px] cursor-pointer items-center justify-center rounded-[14px] text-[24px] hover:bg-chip aria-pressed:bg-chip aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-ink ${FOCUS_RING}`}
              onClick={e => choose(e.currentTarget, emoji)}>{emoji}</button>
          ))}
        </div>
      </section>
    ) : null;
  }
  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-2 rounded-full bg-chip px-3 focus-within:ring-2 focus-within:ring-ink">
        <Search size={18} aria-hidden />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)}
          placeholder="ค้นหาอีโมจิ" aria-label="ค้นหาอีโมจิ" className="h-[42px] min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-sub" />
      </label>
      <div key={query} className="h-[min(46dvh,370px)] overflow-y-auto overscroll-contain">
        {!query.trim() && section('ใช้ล่าสุด', recent)}
        {groups.map(g => section(g.title, g.items))}
        {!groups.length && <p className="py-5 text-center text-sub">ไม่พบอีโมจิ</p>}
      </div>
    </div>
  );
}
