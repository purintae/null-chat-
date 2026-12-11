import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { Peer } from '@/shared/types';
import { menuPlacement } from '../lib/menuPlacement';

type Action = 'remove' | 'block';

interface Props {
  peer: Peer;
  onRemove(): Promise<void>;
  onBlock(): Promise<void>;
}

const copy: Record<Action, { title: (name: string) => string; body: string; confirm: string }> = {
  remove: {
    title: (name) => `ลบ ${name} ออกจากเพื่อน?`,
    body: 'ห้องแชทเดิมยังเปิดอ่านได้ แต่ส่งข้อความไม่ได้จนกว่าจะเป็นเพื่อนกันใหม่',
    confirm: 'ลบเพื่อน',
  },
  block: {
    title: (name) => `บล็อก ${name}?`,
    body: 'เขาจะส่งคำขอเป็นเพื่อนหรือข้อความถึงคุณไม่ได้ ห้องแชทเดิมยังเปิดอ่านได้ และยกเลิกการบล็อกได้ในหัวข้อ "บล็อกไว้"',
    confirm: 'บล็อก',
  },
};

/** The "…" menu on a friend row: remove friend / block, each confirmed first. */
export function FriendActions({ peer, onRemove, onBlock }: Props) {
  const [menu, setMenu] = useState(false);
  const [menuUp, setMenuUp] = useState(false);
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  // Same rule as the message menu: open upward when there's no room below.
  useLayoutEffect(() => {
    if (!menu) {
      setMenuUp(false);
      return;
    }
    const el = menuRef.current;
    const wrap = wrapRef.current;
    if (!el || !wrap) return;
    const area = wrap.closest('main');
    const box = area ? area.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const r = el.getBoundingClientRect();
    const where = menuPlacement({ menuTop: r.top, menuHeight: r.height, anchorTop: wrap.getBoundingClientRect().top }, box);
    if (where === 'up') setMenuUp(true);
    else if (where === 'scroll') el.scrollIntoView({ block: 'nearest' });
  }, [menu]);

  useEffect(() => {
    if (!confirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) setConfirm(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirm, busy]);

  function choose(action: Action) {
    setMenu(false);
    setConfirm(action);
  }

  async function confirmed() {
    if (!confirm) return;
    setBusy(true);
    try {
      await (confirm === 'remove' ? onRemove() : onBlock());
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  const name = peer.profileName || peer.username;

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-label={`ตัวเลือกสำหรับ ${name}`}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu((v) => !v)}
        className="rounded-md p-2 text-neutral-500"
      >
        <MoreHorizontal size={18} aria-hidden="true" />
      </button>

      {menu && (
        <>
          <button type="button" aria-label="ปิดเมนู" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenu(false)} />
          <ul
            ref={menuRef}
            role="menu"
            className={`absolute right-0 z-20 min-w-36 rounded-md border border-neutral-200 bg-white py-1 text-sm shadow-lg ${
              menuUp ? 'bottom-full mb-1' : 'top-full'
            }`}
          >
            <li role="none">
              <button role="menuitem" type="button" className="w-full px-3 py-2 text-left" onClick={() => choose('remove')}>
                ลบเพื่อน
              </button>
            </li>
            <li role="none">
              <button role="menuitem" type="button" className="w-full px-3 py-2 text-left text-red-600" onClick={() => choose('block')}>
                บล็อก
              </button>
            </li>
          </ul>
        </>
      )}

      {confirm && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4 sm:items-center">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="friend-action-title"
            aria-describedby="friend-action-body"
            className="w-full max-w-sm rounded-lg bg-white p-5 shadow-lg"
          >
            <p id="friend-action-title" className="mb-2 break-words font-medium">
              {copy[confirm].title(name)}
            </p>
            <p id="friend-action-body" className="mb-4 text-sm text-neutral-600">
              {copy[confirm].body}
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                autoFocus
                disabled={busy}
                onClick={() => void confirmed()}
                className={`flex-1 rounded-md px-4 py-2 text-white disabled:opacity-40 ${confirm === 'block' ? 'bg-red-600' : 'bg-black'}`}
              >
                {copy[confirm].confirm}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirm(null)}
                className="flex-1 rounded-md border border-neutral-300 px-4 py-2 disabled:opacity-40"
              >
                ยกเลิก
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
