import { BellOff, LoaderCircle, MessageCircle, Plus, RefreshCw, Share, WifiOff } from 'lucide-react';
import { useMemo, useState } from 'react';
import { peerDisplayName } from '../copy';
import { countLabel, listTime } from '../lib/format';
import { chatRowLabel, previewText, roomPreview } from '../lib/roomPreview';
import { shareMyLink } from '../lib/share';
import { useNav } from '../nav/NavProvider';
import { useRooms } from '../rooms';
import { useSession } from '../session';
import { Avatar } from '../ui/Avatar';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Screen } from '../ui/Screen';
import { SearchField } from '../ui/SearchField';
import { toast } from '../ui/toast';
import { BarButton, LargeTitleBar } from '../ui/TopBar';
import { useConnBanner } from '../useConnBanner';

/** The chats tab's root (spec 7.1, Figma 01, D13, D16): newest room first, filtered by name. */
export function Chats() {
  const nav = useNav();
  const { me } = useSession();
  const { rooms, roomsError, refreshRooms, states, isOnline } = useRooms();
  const [query, setQuery] = useState('');

  const rows = useMemo(
    () =>
      (rooms ?? [])
        .map((room) => ({ room, name: room.peer ? peerDisplayName(room.peer) : 'แชท', ...roomPreview(room, states[room.id], me.id) }))
        .sort((a, b) => (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0)),
    [rooms, states, me.id],
  );
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? rows.filter((r) => r.name.toLocaleLowerCase().includes(needle)) : rows;
  const now = Date.now();
  const notice = useConnectionNotice();

  let body;
  if (rooms === null) {
    body = roomsError ? (
      <div className="flex flex-col items-center px-8 py-12 text-center">
        <h2 className="text-title font-bold text-ink">โหลดรายการแชทไม่สำเร็จ</h2>
        <p className="mt-1 text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
        <div className="mt-6">
          <Button kind="secondary" size="md" icon={RefreshCw} label="ลองใหม่" onClick={() => refreshRooms()} />
        </div>
      </div>
    ) : (
      <p role="status" className="px-4 py-12 text-center text-secondary text-sub">
        กำลังโหลด…
      </p>
    );
  } else if (rows.length === 0) {
    body = (
      <div className="pt-[12dvh]">
        <EmptyState
          icon={MessageCircle}
          title="ยังไม่มีแชท"
          body="ส่งลิงก์ของคุณให้เพื่อน พอเพื่อนรับคำขอ ห้องแชทจะขึ้นที่นี่"
          actions={
            <div className="flex flex-col items-center gap-[12px]">
              <Button
                icon={Share}
                label="แชร์ลิงก์ของฉัน"
                onClick={async () => {
                  // 'failed' is also a cancelled share sheet: stay quiet then.
                  if ((await shareMyLink(me.username, location.origin, navigator)) === 'copied') toast('คัดลอกแล้ว');
                }}
              />
              <Button kind="ghost" label="เพิ่มด้วย username" onClick={() => nav.push({ name: 'addFriend' })} />
            </div>
          }
        />
      </div>
    );
  } else if (shown.length === 0) {
    body = <p className="px-8 py-12 text-center text-secondary text-sub">ไม่พบแชทที่ตรงกับคำค้นหา</p>;
  } else {
    body = (
      <ul>
        {shown.map(({ room, name, lastMessage, unread }) => (
          <li key={room.id}>
            <ChatRow
              name={name}
              online={room.peer ? isOnline(room.peer) : false}
              preview={previewText(lastMessage, me.id)}
              time={lastMessage ? listTime(lastMessage.createdAt, now) : ''}
              unread={unread}
              muted={room.notify === 'none'}
              onOpen={() => nav.push({ name: 'room', roomId: room.id })}
            />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Screen
      tabBar
      // The connection notice sits in the sticky bar, under the title: a list scrolled far down
      // still shows it (spec 12), and the bar's scroll edge covers it.
      bar={<LargeTitleBar title="แชท" action={<BarButton icon={Plus} label="แชทใหม่" onClick={() => nav.push({ name: 'newChat' })} />} below={notice} />}
    >
      {rows.length > 0 && (
        <div className="px-4 py-2">
          <SearchField value={query} onChange={setQuery} label="ค้นหาแชท" />
        </div>
      )}
      {body}
    </Screen>
  );
}

/**
 * One chat (Figma "Chat Row"): avatar 56 with the online dot, bold name (+ BellOff when muted),
 * two lines of the last message, time over the unread count. The whole row is one button whose
 * label says it all, since a label replaces what is inside.
 */
function ChatRow(row: { name: string; online: boolean; preview: string; time: string; unread: number; muted: boolean; onOpen(): void }) {
  const { name, online, preview, time, unread, muted, onOpen } = row;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={chatRowLabel(row)}
      className="flex min-h-20 w-full cursor-pointer items-start gap-3 px-4 py-3 text-left hover:bg-chip/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink active:bg-chip"
    >
      <Avatar name={name} size={56} online={online} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-body font-bold text-ink">{name}</span>
          {muted && <BellOff aria-hidden className="size-[14px] shrink-0 text-sub" />}
        </span>
        <span className="line-clamp-2 text-secondary leading-[1.35] text-sub">{preview}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-2">
        <span className="text-caption text-sub">{time}</span>
        {unread > 0 && <span className="min-w-[22px] rounded-full bg-primary px-1.5 py-0.5 text-center text-caption font-bold text-on-primary">{countLabel(unread)}</span>}
      </span>
    </button>
  );
}

/**
 * The connection notice under the title (spec 12, Figma D16), one at a time: offline, then can't
 * connect (with retry), then "connecting" (after 1 s, so it doesn't flash). Each is its own status
 * region (Banner is one already); null when the socket is fine, so the bar keeps its height.
 */
function useConnectionNotice() {
  const banner = useConnBanner();
  const { reconnect } = useSession();
  if (banner === 'connecting') {
    return (
      <p role="status" className="flex items-center justify-center gap-2 text-caption text-sub">
        <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
        กำลังเชื่อมต่อ…
      </p>
    );
  }
  if (banner === 'failed') {
    return <Banner action={<Button kind="secondary" size="sm" label="ลองใหม่" onClick={reconnect} />}>เชื่อมต่อกับเซิร์ฟเวอร์ไม่ได้ ข้อความใหม่อาจยังไม่ขึ้น</Banner>;
  }
  if (banner === 'offline') return <Banner icon={WifiOff}>ออฟไลน์อยู่</Banner>;
  return null;
}
