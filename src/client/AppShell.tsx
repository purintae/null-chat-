import { useEffect, useRef, useState } from 'react';
import { LogOut } from 'lucide-react';
import { api } from './api';
import { LoginApprovalDialog } from './components/LoginApprovalDialog';
import { RoomsProvider } from './rooms';
import { Friends } from './screens/Friends';
import { Room } from './screens/Room';
import { Rooms } from './screens/Rooms';
import { Settings } from './screens/Settings';
import { useSession } from './session';

type Tab = 'friends' | 'rooms' | 'settings';
const TABS: { id: Tab; label: string }[] = [
  { id: 'friends', label: 'เพื่อน' },
  { id: 'rooms', label: 'แชท' },
  { id: 'settings', label: 'ตั้งค่า' },
];

/** Signed-in frame: header, the three tabs and the chat room that opens over "แชท". */
export function AppShell() {
  return (
    <RoomsProvider>
      <Shell />
    </RoomsProvider>
  );
}

function Shell() {
  const { me, status, logout, pendingAdd, clearPendingAdd, connectionFailed, reconnect } = useSession();
  const [tab, setTab] = useState<Tab>('rooms');
  const [roomId, setRoomId] = useState<string | null>(null);
  const [addedNotice, setAddedNotice] = useState(false);
  const addInFlight = useRef(false);

  // A `/add/:username` link: send the request once signed in, then show Friends.
  useEffect(() => {
    if (!pendingAdd || addInFlight.current) return;
    addInFlight.current = true;
    const username = pendingAdd;
    setTab('friends');
    setRoomId(null);
    api
      .requestFriend(username)
      .catch(() => {
        /* "ส่งคำขอแล้ว" is shown either way, so nobody can probe which usernames exist */
      })
      .finally(() => {
        setAddedNotice(true);
        clearPendingAdd();
        addInFlight.current = false;
        if (location.pathname.startsWith('/add/')) history.replaceState(null, '', '/');
      });
  }, [pendingAdd, clearPendingAdd]);

  function openRoom(id: string) {
    setTab('rooms');
    setRoomId(id);
  }

  return (
    <div className="mx-auto flex h-dvh max-w-2xl flex-col">
      <header className="flex items-center justify-between border-b border-neutral-200 p-3">
        <div>
          <p className="font-medium">{me.profileName}</p>
          <p className="text-xs text-neutral-500">
            {me.username}
            {status !== 'open' && !connectionFailed && ' · กำลังเชื่อมต่อ…'}
          </p>
        </div>
        <button type="button" onClick={() => void logout()} aria-label="ออกจากระบบ" className="rounded-md p-2">
          <LogOut size={20} aria-hidden="true" />
        </button>
      </header>
      {connectionFailed && (
        <div role="alert" className="flex items-center justify-between gap-3 bg-red-50 px-3 py-2 text-sm">
          <p>เชื่อมต่อกับเซิร์ฟเวอร์ไม่ได้</p>
          <button type="button" onClick={reconnect} className="rounded-md border border-red-300 px-3 py-1">
            เชื่อมต่อใหม่
          </button>
        </div>
      )}
      <main className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === 'friends' && <Friends onOpenRoom={openRoom} addedNotice={addedNotice} />}
        {tab === 'rooms' &&
          (roomId ? <Room key={roomId} roomId={roomId} onBack={() => setRoomId(null)} /> : <Rooms onOpen={setRoomId} />)}
        {tab === 'settings' && <Settings />}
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
