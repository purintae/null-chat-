import { ChevronRight, Plus, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { usernameFromInput, isUsernameFormat } from '@/shared/names';
import { FriendOverlay } from '../components/FriendOverlay';
import { filterPeople, friendRowLabel, sortPeople } from '../lib/friends';
import { useNav } from '../nav/NavProvider';
import { usePeerOnline } from '../rooms';
import { useOpenPage } from '../shell/openPage';
import { useFriendLists } from '../useFriendLists';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { ListRow } from '../ui/ListRow';
import { LoadError, Loading } from '../ui/LoadError';
import { Screen } from '../ui/Screen';
import { SearchField } from '../ui/SearchField';
import { BarButton, LargeTitleBar } from '../ui/TopBar';

/**
 * The friends tab's root (spec 6.4, Figma 04, D15): my friends by name, filtered on this device.
 * A row opens the friend's page, where mute, remove and block live. Incoming requests are not here:
 * they arrive in the activity tab (Task 12).
 */
export function Friends() {
  const nav = useNav();
  const peerOnline = usePeerOnline();
  const open = useOpenPage();
  const { lists, failed, reload } = useFriendLists();
  const [query, setQuery] = useState('');

  const friends = useMemo(() => sortPeople(lists?.friends ?? []), [lists]);
  const shown = filterPeople(friends, query);

  const prefill = usernameFromInput(query);
  const complete = isUsernameFormat(prefill);
  const pending = lists?.outgoing ?? [];

  let body;
  if (lists === null) {
    body = failed ? <LoadError title="โหลดรายชื่อเพื่อนไม่สำเร็จ" onRetry={reload} /> : <Loading />;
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
        <h2 id="friends-count" className={shown.length ? 'px-[16px] pt-[12px] pb-[4px] text-caption font-bold text-sub' : 'sr-only'}>
          {query.trim() ? 'พบ ' + shown.length + ' จาก ' + friends.length + ' คน' : 'เพื่อน ' + friends.length + ' คน'}
        </h2>
        {shown.length === 0 ? (
          <div className="flex flex-col items-center gap-4 px-4 py-12">
            <p className="text-secondary text-sub">ไม่พบในรายชื่อเพื่อน</p>
            <Button label={complete ? 'เพิ่มเพื่อนคนนี้' : 'เพิ่มเพื่อน'}
              onClick={() => nav.push({ name: 'addFriend', prefill: complete ? prefill : query.trim(), focus: !complete })} />
          </div>
        ) : (
          <ul>
            {shown.map((p) => {
              // Presence comes from the rooms list, refreshed together with the live frames, so a dot
              // never flips back to what an older friends list said (`p` only when there is no room).
              const online = peerOnline(p);
              return (
                <li key={p.userId}>
                  <ListRow
                    leading={<Avatar name={p.profileName} avatarId={p.avatarId} size={48} online={online} />}
                    title={p.profileName}
                    subtitle={p.username}
                    label={friendRowLabel(p, online)}
                    onClick={() => nav.push({ name: 'friend', userId: p.userId })}
                    current={open?.name === 'friend' && open.userId === p.userId}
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
      {!nav.wide && pending.length > 0 && !query.trim() && (
        <div className="mx-4 my-2 overflow-hidden rounded-2xl bg-surface">
          <ListRow leading={<Users aria-hidden />} title="คำขอที่ส่งไปแล้ว"
            trailing={<>{pending.length}<ChevronRight aria-hidden /></>}
            onClick={() => nav.push({ name: 'addFriend', pending: true })} />
        </div>
      )}
      {body}
      <FriendOverlay tab="friends" outgoing={pending} onSent={() => {
        setQuery('');
        void reload();
      }} />
    </Screen>
  );
}
