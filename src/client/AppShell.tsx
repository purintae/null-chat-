import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { LoginApprovalDialog } from './components/LoginApprovalDialog';
import { useSession } from './session';

type Tab = 'friends' | 'rooms' | 'settings';
const TABS: { id: Tab; label: string }[] = [
  { id: 'friends', label: 'เพื่อน' },
  { id: 'rooms', label: 'แชท' },
  { id: 'settings', label: 'ตั้งค่า' },
];

/** Signed-in frame. Task 14 fills the tab panels (friends, rooms/chat, settings). */
export function AppShell() {
  const { me, status, logout } = useSession();
  const [tab, setTab] = useState<Tab>('rooms');

  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col">
      <header className="flex items-center justify-between border-b border-neutral-200 p-3">
        <div>
          <p className="font-medium">{me.profileName}</p>
          <p className="text-xs text-neutral-500">
            {me.username}
            {status !== 'open' && ' · กำลังเชื่อมต่อ…'}
          </p>
        </div>
        <button type="button" onClick={() => void logout()} aria-label="ออกจากระบบ" className="rounded-md p-2">
          <LogOut size={20} aria-hidden="true" />
        </button>
      </header>
      <main className="flex-1 p-4">
        {/* TASK 14: render the friends / rooms+chat / settings panel for `tab` here. */}
        <p className="text-neutral-500" data-tab={tab}>
          {TABS.find((t) => t.id === tab)?.label}
        </p>
      </main>
      <nav className="flex border-t border-neutral-200" aria-label="เมนูหลัก">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`flex-1 p-3 ${tab === t.id ? 'font-semibold' : 'text-neutral-500'}`}
          >
            {t.label}
          </button>
        ))}
      </nav>
      <LoginApprovalDialog />
    </div>
  );
}
