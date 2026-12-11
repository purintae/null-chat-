import { useCallback, useEffect, useRef, useState } from 'react';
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
  const { me, status, logout, logoutFailed, pendingAdd, clearPendingAdd, connectionFailed, reconnect } = useSession();
  const [tab, setTab] = useState<Tab>('rooms');
  const [roomId, setRoomId] = useState<string | null>(null);
  const [addedNotice, setAddedNotice] = useState(false);
  const [addBusy, setAddBusy] = useState(false);
  const addInFlight = useRef(false);

  const finishAdd = useCallback(() => {
    clearPendingAdd();
    if (location.pathname.startsWith('/add/')) history.replaceState(null, '', '/');
  }, [clearPendingAdd]);

  const sendAdd = useCallback(
    (username: string) => {
      if (addInFlight.current) return;
      addInFlight.current = true;
      setAddBusy(true);
      api
        .requestFriend(username)
        .catch(() => {
          /* "ส่งคำขอแล้ว" is shown either way, so nobody can probe which usernames exist */
        })
        .finally(() => {
          setAddedNotice(true);
          finishAdd();
          addInFlight.current = false;
          setAddBusy(false);
        });
    },
    [finishAdd],
  );

  // A `/add/:username` link shows Friends. It is sent at once only right after
  // signing up from the link; a user who was already signed in confirms first.
  useEffect(() => {
    if (!pendingAdd) return;
    setTab('friends');
    setRoomId(null);
    if (!pendingAdd.confirm) sendAdd(pendingAdd.username);
  }, [pendingAdd, sendAdd]);

  function openRoom(id: string) {
    setTab('rooms');
    setRoomId(id);
  }

  return (
    <div className="app-shell mx-auto flex max-w-2xl flex-col">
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
      {logoutFailed && (
        <div role="alert" className="flex items-center justify-between gap-3 bg-red-50 px-3 py-2 text-sm">
          <p>ออกจากระบบไม่สำเร็จ</p>
          <button type="button" onClick={() => void logout()} className="rounded-md border border-red-300 px-3 py-1">
            ลองอีกครั้ง
          </button>
        </div>
      )}
      {connectionFailed && (
        <div role="alert" className="flex items-center justify-between gap-3 bg-red-50 px-3 py-2 text-sm">
          <p>เชื่อมต่อกับเซิร์ฟเวอร์ไม่ได้</p>
          <button type="button" onClick={reconnect} className="rounded-md border border-red-300 px-3 py-1">
            เชื่อมต่อใหม่
          </button>
        </div>
      )}
      <main
        className={
          // An open chat scrolls only its message list, so <main> must not be a
          // scroll container there (iOS would chain the scroll to the whole page).
          tab === 'rooms' && roomId
            ? 'flex min-h-0 flex-1 flex-col overflow-hidden p-4'
            : 'min-h-0 flex-1 overflow-y-auto overscroll-y-contain p-4'
        }
      >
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
      {pendingAdd?.confirm && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4 sm:items-center">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="add-confirm-text"
            className="w-full max-w-sm rounded-lg bg-white p-5 shadow-lg"
          >
            <p id="add-confirm-text" className="mb-4 break-words">
              ส่งคำขอเป็นเพื่อนถึง <span className="font-mono">{pendingAdd.username}</span>?
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                disabled={addBusy}
                onClick={() => sendAdd(pendingAdd.username)}
                className="flex-1 rounded-md bg-black px-4 py-2 text-white disabled:opacity-40"
              >
                ส่งคำขอ
              </button>
              <button
                type="button"
                disabled={addBusy}
                onClick={finishAdd}
                className="flex-1 rounded-md border border-neutral-300 px-4 py-2 disabled:opacity-40"
              >
                ยกเลิก
              </button>
            </div>
          </div>
        </div>
      )}
      <LoginApprovalDialog />
    </div>
  );
}
