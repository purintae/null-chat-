import { Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { filterPeople, friendRowLabel, roomsByPeer, sortPeople } from '../lib/friends';
import { useNav } from '../nav/NavProvider';
import { useRooms } from '../rooms';
import { useFriendLists } from '../useFriendLists';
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
  const { rooms, isOnline } = useRooms();
  const { lists, failed, reload } = useFriendLists();
  const [query, setQuery] = useState('');

  const friends = lists?.friends ?? null;
  const sorted = useMemo(() => sortPeople(friends ?? []), [friends]);
  const shown = filterPeople(sorted, query);
  // Presence from the rooms list, as on the friends tab (one source for every dot).
  const byPeer = useMemo(() => roomsByPeer(rooms), [rooms]);

  let body;
  if (friends === null) {
    body = failed ? (
      <div className="flex flex-col items-center px-[32px] py-[48px] text-center">
        <h2 className="text-title font-bold text-ink">โหลดรายชื่อเพื่อนไม่สำเร็จ</h2>
        <p className="mt-[4px] text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
        <div className="mt-[24px]">
          <Button kind="secondary" size="md" label="ลองใหม่" onClick={reload} />
        </div>
      </div>
    ) : (
      <p role="status" className="px-[16px] py-[48px] text-center text-secondary text-sub">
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
    body = <p className="px-[32px] py-[48px] text-center text-secondary text-sub">ไม่พบเพื่อนที่ตรงกับคำค้นหา</p>;
  } else {
    body = (
      <>
        <h2 className="px-[16px] pt-[12px] pb-[4px] text-caption font-bold text-sub">เพื่อน {friends.length} คน</h2>
        <ul>
          {shown.map((p) => {
            const online = isOnline(byPeer.get(p.userId)?.peer ?? p);
            return (
              <li key={p.userId}>
                <ListRow
                  leading={<Avatar name={p.profileName} avatarId={p.avatarId} size={48} online={online} />}
                  title={p.profileName}
                  subtitle={p.username}
                  label={friendRowLabel(p, online)}
                  // A friend always has a direct room; without one the row just can't be opened.
                  onClick={p.roomId ? () => nav.replace({ name: 'room', roomId: p.roomId! }) : undefined}
                />
              </li>
            );
          })}
        </ul>
      </>
    );
  }

  return (
    <Screen bar={<NavBar onBack={nav.back} title="แชทใหม่" />}>
      {friends !== null && friends.length > 0 && (
        <div className="px-[16px] py-[8px]">
          <SearchField value={query} onChange={setQuery} label="ค้นหาเพื่อน" />
        </div>
      )}
      {body}
    </Screen>
  );
}
