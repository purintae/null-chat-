import { Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Peer } from '@/shared/types';
import { api } from '../api';
import { useNav } from '../nav/NavProvider';
import { useRooms } from '../rooms';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { ListRow } from '../ui/ListRow';
import { Screen } from '../ui/Screen';
import { SearchField } from '../ui/SearchField';
import { NavBar } from '../ui/TopBar';

/**
 * "แชทใหม่" (the chats tab's +): a stacked page that lists friends, so back (system, edge swipe or
 * the bar's) closes it like any page. Picking a friend swaps this page for their direct room, so back
 * from the room lands on the chats list, not here (iOS Messages and LINE do the same).
 */
export function FriendPicker() {
  const nav = useNav();
  const { friendsVersion, isOnline } = useRooms();
  const [friends, setFriends] = useState<Peer[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      setFriends((await api.friends()).friends);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  // `friendsVersion` bumps on `friends.changed` and after a reconnect.
  useEffect(() => {
    void load();
  }, [load, friendsVersion]);

  const sorted = useMemo(() => [...(friends ?? [])].sort((a, b) => a.profileName.localeCompare(b.profileName, 'th')), [friends]);
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? sorted.filter((p) => p.profileName.toLocaleLowerCase().includes(needle) || p.username.includes(needle)) : sorted;

  let body;
  if (friends === null) {
    body = failed ? (
      <div className="flex flex-col items-center px-8 py-12 text-center">
        <h2 className="text-title font-bold text-ink">โหลดรายชื่อเพื่อนไม่สำเร็จ</h2>
        <p className="mt-1 text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
        <div className="mt-6">
          <Button kind="secondary" size="md" label="ลองใหม่" onClick={load} />
        </div>
      </div>
    ) : (
      <p role="status" className="px-4 py-12 text-center text-secondary text-sub">
        กำลังโหลด…
      </p>
    );
  } else if (friends.length === 0) {
    body = (
      <div className="pt-[12dvh]">
        <EmptyState
          icon={Users}
          title="ยังไม่มีเพื่อน"
          body="แอดด้วย username หรือส่งลิงก์ของคุณให้เพื่อน"
          actions={<Button label="เพิ่มเพื่อน" onClick={() => nav.replace({ name: 'addFriend' })} />}
        />
      </div>
    );
  } else if (shown.length === 0) {
    body = <p className="px-8 py-12 text-center text-secondary text-sub">ไม่พบเพื่อนที่ตรงกับคำค้นหา</p>;
  } else {
    body = (
      <>
        <h2 className="px-4 pt-3 pb-1 text-caption font-bold text-sub">เพื่อน {friends.length} คน</h2>
        <ul>
          {shown.map((p) => (
            <li key={p.userId}>
              <ListRow
                leading={<Avatar name={p.profileName} size={48} online={isOnline(p)} />}
                title={p.profileName}
                subtitle={p.username}
                // A friend always has a direct room; without one the row just can't be opened.
                onClick={p.roomId ? () => nav.replace({ name: 'room', roomId: p.roomId! }) : undefined}
              />
            </li>
          ))}
        </ul>
      </>
    );
  }

  return (
    <Screen bar={<NavBar onBack={nav.back} title="แชทใหม่" />}>
      {friends !== null && friends.length > 0 && (
        <div className="px-4 py-2">
          <SearchField value={query} onChange={setQuery} label="ค้นหาเพื่อน" />
        </div>
      )}
      {body}
    </Screen>
  );
}
