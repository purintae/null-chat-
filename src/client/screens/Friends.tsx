import { Plus, RefreshCw, Users } from 'lucide-react';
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
import { BarButton, LargeTitleBar } from '../ui/TopBar';

/**
 * The friends tab's root (spec 6.4, Figma 04, D15): my friends by name, filtered on this device.
 * A row opens the friend's page, where mute, remove and block live. Friend requests are not here:
 * they arrive in the activity tab (Task 12).
 */
export function Friends() {
  const nav = useNav();
  const { rooms, isOnline } = useRooms();
  const { lists, failed, reload } = useFriendLists();
  const [query, setQuery] = useState('');

  const friends = useMemo(() => sortPeople(lists?.friends ?? []), [lists]);
  const shown = filterPeople(friends, query);
  // Presence comes from the rooms list, refreshed together with the live map that isOnline reads,
  // so a dot never flips back to what an older friends list said (`p` only when there is no room).
  const byPeer = useMemo(() => roomsByPeer(rooms), [rooms]);

  let body;
  if (lists === null) {
    body = failed ? (
      <div className="flex flex-col items-center px-[32px] py-[48px] text-center">
        <h2 className="text-title font-bold text-ink">โหลดรายชื่อเพื่อนไม่สำเร็จ</h2>
        <p className="mt-[4px] text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
        <div className="mt-[24px]">
          <Button kind="secondary" size="md" icon={RefreshCw} label="ลองใหม่" onClick={reload} />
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
          actions={<Button label="เพิ่มเพื่อน" onClick={() => nav.push({ name: 'addFriend' })} />}
        />
      </div>
    );
  } else {
    body = (
      <section aria-labelledby="friends-count">
        <h2 id="friends-count" className="px-[16px] pt-[12px] pb-[4px] text-caption font-bold text-sub">
          เพื่อน {friends.length} คน
        </h2>
        {shown.length === 0 ? (
          <p className="px-[32px] py-[48px] text-center text-secondary text-sub">ไม่พบเพื่อนที่ตรงกับคำค้นหา</p>
        ) : (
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
                    onClick={() => nav.push({ name: 'friend', userId: p.userId })}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  }

  return (
    <Screen tabBar bar={<LargeTitleBar title="เพื่อน" action={<BarButton icon={Plus} label="เพิ่มเพื่อน" onClick={() => nav.push({ name: 'addFriend' })} />} />}>
      {friends.length > 0 && (
        <div className="px-[16px] py-[8px]">
          <SearchField value={query} onChange={setQuery} label="ค้นหาเพื่อน" />
        </div>
      )}
      {body}
    </Screen>
  );
}
