import type { Tab } from '@/client/nav/routes';
import { useRoomsList } from '@/client/rooms';
import { TABS } from './TabBar';

/** What the empty main area says on each tab (the plan's Global Constraints, Figma A1–A4). */
const EMPTY_TEXT: Record<Exclude<Tab, 'chats'>, string> = {
  friends: 'เลือกเพื่อนเพื่อดูโปรไฟล์',
  activity: 'การแจ้งเตือนทั้งหมดอยู่ทางซ้าย',
  more: 'เลือกเมนูทางซ้าย',
};

function ChatHint() {
  const { rooms } = useRoomsList();
  // Loading, unavailable and retry states already have their own UI in the list.
  if (rooms === null) return null;
  return rooms.length ? 'เลือกแชทเพื่อเริ่มคุย' : 'แชร์ลิงก์หรือเพิ่มเพื่อนทางซ้ายเพื่อเริ่มคุย';
}

/** The main area with no page open (desktop spec 5.3): the tab's icon over one line, centred, in `sub`. */
export function EmptyPane({ tab }: { tab: Tab }) {
  const Icon = TABS.find((t) => t.tab === tab)!.Icon;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-[12px] px-[32px] text-center">
      <Icon aria-hidden className="size-[32px] text-sub" />
      <p className="text-[17px] text-sub empty:hidden">{tab === 'chats' ? <ChatHint /> : EMPTY_TEXT[tab]}</p>
    </div>
  );
}
