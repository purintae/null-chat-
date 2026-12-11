import { useMemo } from 'react';
import { peerDisplayName } from '../copy';
import { roomPreview } from '../lib/roomPreview';
import { useRooms } from '../rooms';
import { useSession } from '../session';

export function Rooms({ onOpen }: { onOpen(roomId: string): void }) {
  const { me } = useSession();
  const { rooms, roomsError, refreshRooms, states, isOnline } = useRooms();

  const rows = useMemo(
    () =>
      (rooms ?? [])
        .map((r) => ({ room: r, ...roomPreview(r, states[r.id], me.id) }))
        .sort((a, b) => (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0)),
    [rooms, states, me.id],
  );

  if (rooms === null) {
    return roomsError ? (
      <div className="p-4 text-center">
        <p>โหลดรายการแชทไม่สำเร็จ</p>
        <button type="button" className="mt-2 underline" onClick={() => void refreshRooms()}>
          ลองใหม่
        </button>
      </div>
    ) : (
      <p className="p-4 text-center text-neutral-500">กำลังโหลด…</p>
    );
  }
  if (rows.length === 0) {
    return <p className="p-4 text-center text-neutral-500">ยังไม่มีแชท เพิ่มเพื่อนเพื่อเริ่มคุยได้เลย</p>;
  }

  return (
    <ul className="divide-y divide-neutral-100">
      {rows.map(({ room, lastMessage, unread }) => {
        const online = room.peer ? isOnline(room.peer) : false;
        const preview = lastMessage
          ? lastMessage.deletedAt !== null
            ? 'ยกเลิกข้อความแล้ว'
            : `${lastMessage.senderId === me.id ? 'คุณ: ' : ''}${lastMessage.text ?? ''}`
          : 'ยังไม่มีข้อความ';
        return (
          <li key={room.id}>
            <button type="button" onClick={() => onOpen(room.id)} className="flex w-full items-center gap-3 px-1 py-3 text-left">
              <span
                role="img"
                aria-label={online ? 'ออนไลน์' : 'ออฟไลน์'}
                className={`size-2.5 shrink-0 rounded-full ${online ? 'bg-green-500' : 'bg-neutral-300'}`}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{room.peer ? peerDisplayName(room.peer) : 'แชท'}</span>
                <span className="block truncate text-sm text-neutral-500">{preview}</span>
              </span>
              {unread > 0 && (
                <span
                  aria-label={`ยังไม่อ่าน ${unread} ข้อความ`}
                  className="min-w-6 rounded-full bg-black px-2 py-0.5 text-center text-xs text-white"
                >
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
