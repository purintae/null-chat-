import { Bell, BellOff, MessageCircle, Plus, Share, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { FriendOverlay } from '../components/FriendOverlay';
import { RefreshNotice, useConnectionNotice } from '../components/ConnectionNotice';
import { peerDisplayName } from '../copy';
import { countLabel, listTime } from '../lib/format';
import { chatRowLabel, DRAFT_LABEL, draftPreview, previewText, roomPreview, sortRooms } from '../lib/roomPreview';
import { dismissPushPrompt, pushPromptDismissed, shouldOfferPush } from '../lib/onboarding';
import { personMatcher } from '../lib/peopleSearch';
import { shareMyLink } from '../lib/share';
import { safeStorage } from '../lib/storage';
import { useDrafts } from '../local/drafts';
import { enablePush } from '../push/push';
import { ENABLE_FAILED, usePushState } from '../push/usePushState';
import { useNav } from '../nav/NavProvider';
import { useRoomActions, useRoomsData, useRoomsList } from '../rooms';
import { useSession } from '../session';
import { useListShowing, useOpenPage } from '../shell/openPage';
import { Avatar } from '../ui/Avatar';
import { Button, FOCUS_RING } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { ROW_CURRENT, ROW_PRESSABLE } from '../ui/ListRow';
import { LoadError, Loading } from '../ui/LoadError';
import { Screen } from '../ui/Screen';
import { SearchField } from '../ui/SearchField';
import { toast } from '../ui/toast';
import { BarButton, LargeTitleBar } from '../ui/TopBar';

/** The chats tab's root (spec 7.1, Figma 01, D13, D16): newest room first, filtered by name or username. */
export function Chats() {
  const nav = useNav();
  const { me } = useSession();
  const { rooms, roomsError, staleRooms = [], isOnline } = useRoomsList();
  const { states } = useRoomsData();
  const { refreshRooms } = useRoomActions();
  const drafts = useDrafts();
  const open = useOpenPage();
  const showing = useListShowing('chats');
  const [query, setQuery] = useState('');

  const rows = useMemo(
    () =>
      sortRooms((rooms ?? []).map((room) => ({ room, name: room.peer ? peerDisplayName(room.peer) : 'แชท', ...roomPreview(room, states[room.id], me.id) }))),
    [rooms, states, me.id],
  );
  const matches = personMatcher(query);
  const shown = matches ? rows.filter(({ name, room }) => matches(name, room.peer?.username ?? '')) : rows;
  const now = Date.now();
  const { notice } = useConnectionNotice('ออฟไลน์อยู่');

  let body;
  if (rooms === null) {
    body = staleRooms.length ? null : roomsError ? <LoadError title="โหลดรายการแชทไม่สำเร็จ" onRetry={refreshRooms} /> : <Loading />;
  } else if (rows.length === 0) {
    body = (
      <div className="pt-[12dvh]">
        <EmptyState
          icon={MessageCircle}
          title="ยังไม่มีแชท"
          body="ส่งลิงก์ให้เพื่อน แล้วรับคำขอของเพื่อน ที่แท็บการแจ้งเตือน"
          actions={
            <div className="flex flex-col items-center gap-[12px]">
              <Button
                icon={Share}
                label="แชร์ลิงก์ของฉัน"
                onClick={async () => {
                  const result = await shareMyLink(me.username, location.origin, navigator);
                  if (result === 'copied') toast('คัดลอกแล้ว');
                  if (result === 'failed') toast('แชร์ไม่ได้ ลองอีกครั้งหรือเพิ่มด้วย username');
                }}
              />
              <Button kind="ghost" label="เพิ่มด้วย username" onClick={() => nav.push({ name: 'addFriend', focus: true })} />
            </div>
          }
        />
      </div>
    );
  } else if (shown.length === 0) {
    body = <p className="px-[32px] py-[48px] text-center text-secondary text-sub">ไม่พบแชทที่ตรงกับคำค้นหา</p>;
  } else {
    body = (
      <ul>
        {shown.map(({ room, name, lastMessage, unread }) => (
          <li key={room.id}>
            <ChatRow
              name={name}
              avatarId={room.peer?.avatarId ?? null}
              online={room.peer ? isOnline(room.peer) : false}
              preview={previewText(lastMessage, me.id)}
              draft={draftPreview(drafts[room.id])}
              time={lastMessage ? listTime(lastMessage.createdAt, now) : ''}
              unread={unread}
              muted={room.notify === 'none'}
              onOpen={() => nav.push({ name: 'room', roomId: room.id })}
              current={open?.name === 'room' && open.roomId === room.id}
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
      bar={<LargeTitleBar title="แชท" action={<BarButton icon={Plus} label="แชทใหม่" onClick={() => nav.push({ name: 'newChat' })} />} below={notice ?? (staleRooms.length > 0 && <RefreshNotice onRetry={refreshRooms} />)} />}
    >
      <PushPrompt active={showing} />
      {rows.length > 0 && (
        <div className="px-[16px] py-[8px]">
          <SearchField value={query} onChange={setQuery} label="ค้นหาแชท" />
        </div>
      )}
      {body}
      <FriendOverlay tab="chats" />
    </Screen>
  );
}

/**
 * The enable-notifications strip (Figma P9), over the search field: only where push can be turned on,
 * is off, and was not waved away. "เปิด" asks for permission straight from the tap. Allowed or
 * refused, the strip goes (the state is read again, as it is whenever the tab comes back to the front); a failure keeps it, with a toast. "✕" is
 * remembered on this device.
 */
function PushPrompt({ active }: { active: boolean }) {
  const { support, on, ready, refresh } = usePushState(active);
  const [dismissed, setDismissed] = useState(() => pushPromptDismissed(safeStorage('local')));

  function turnOn() {
    // enablePush asks for permission first thing: nothing may be awaited before it.
    void enablePush().then((r) => {
      if (r === 'failed') toast(ENABLE_FAILED);
      return refresh();
    });
  }

  if (!ready || !shouldOfferPush({ support, on, dismissed })) return null;
  return (
    <div className="px-[16px] pt-[8px]">
      <div role="status" className="flex items-center gap-[12px] rounded-[16px] bg-surface py-[12px] pr-[8px] pl-[16px] text-secondary text-ink">
        <Bell aria-hidden className="size-5 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-bold">เปิดการแจ้งเตือน</p>
          <p className="text-caption text-sub">รู้ทันทีเมื่อมีข้อความใหม่</p>
        </div>
        <Button size="sm" label="เปิด" onClick={turnOn} />
        <button
          type="button"
          aria-label="ไม่ต้องชวนอีก"
          onClick={() => {
            dismissPushPrompt(safeStorage('local'));
            setDismissed(true);
          }}
          className={`flex size-[32px] shrink-0 cursor-pointer items-center justify-center rounded-full text-sub hover:bg-chip active:bg-chip ${FOCUS_RING}`}
        >
          <X aria-hidden className="size-[18px]" />
        </button>
      </div>
    </div>
  );
}

/**
 * One chat (Figma "Chat Row"): avatar 56 with the online dot, bold name (+ BellOff when muted),
 * two lines of the last message, time over the unread count. A draft takes the last message's place
 * (Figma P12): "แบบร่าง:" bold in ink, then the draft in the line's own style; the time and the count
 * stay. The whole row is one button whose label says it all, since a label replaces what is inside.
 * `current`: the room open beside the list on the desktop layouts (`aria-current`, `chip`).
 */
function ChatRow(row: {
  name: string;
  avatarId: string | null;
  online: boolean;
  preview: string;
  /** The room's draft on one line, or null. */
  draft: string | null;
  time: string;
  unread: number;
  muted: boolean;
  onOpen(): void;
  current: boolean;
}) {
  const { name, avatarId, online, preview, draft, time, unread, muted, onOpen, current } = row;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={chatRowLabel(row)}
      aria-current={current ? 'page' : undefined}
      className={`flex min-h-20 w-full items-start gap-[12px] px-[16px] py-[12px] text-left ${current ? ROW_CURRENT : ROW_PRESSABLE}`}
    >
      <Avatar name={name} avatarId={avatarId} size={56} online={online} />
      <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
        <span className="flex min-w-0 items-center gap-[6px]">
          <span className="truncate text-body font-bold text-ink">{name}</span>
          {muted && <BellOff aria-hidden className="size-[14px] shrink-0 text-sub" />}
        </span>
        <span className="line-clamp-2 text-secondary leading-[1.35] text-sub">
          {draft === null ? (
            preview
          ) : (
            <>
              <span className="font-bold text-ink">{DRAFT_LABEL}</span> {draft}
            </>
          )}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-[8px]">
        <span className="text-caption text-sub">{time}</span>
        {unread > 0 && <span className="min-w-[22px] rounded-full bg-primary px-[6px] py-[2px] text-center text-caption font-bold text-on-primary">{countLabel(unread)}</span>}
      </span>
    </button>
  );
}
