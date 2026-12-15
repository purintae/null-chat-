import type { Tab } from '@/client/nav/routes';
import { TABS } from './TabBar';

/** What the empty main area says on each tab (the plan's Global Constraints, Figma A1–A4). */
const EMPTY_TEXT: Record<Tab, string> = {
  chats: 'เลือกแชทเพื่อเริ่มคุย',
  friends: 'เลือกเพื่อนเพื่อดูโปรไฟล์',
  activity: 'การแจ้งเตือนทั้งหมดอยู่ทางซ้าย',
  more: 'เลือกเมนูทางซ้าย',
};

/** The main area with no page open (desktop spec 5.3): the tab's icon over one line, centred, in `sub`. */
export function EmptyPane({ tab }: { tab: Tab }) {
  const Icon = TABS.find((t) => t.tab === tab)!.Icon;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-[12px] px-[32px] text-center">
      <Icon aria-hidden className="size-[32px] text-sub" />
      <p className="text-[17px] text-sub">{EMPTY_TEXT[tab]}</p>
    </div>
  );
}
