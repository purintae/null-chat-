import { RefreshCw, ShieldBan } from 'lucide-react';
import { useMemo, useRef } from 'react';
import type { Peer } from '@/shared/types';
import { api } from '../../api';
import { apiErrorText, UNBLOCK_NOTE } from '../../copy';
import { sortPeople } from '../../lib/friends';
import { useNav } from '../../nav/NavProvider';
import { useRooms } from '../../rooms';
import { useFriendLists } from '../../useFriendLists';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { ListRow } from '../../ui/ListRow';
import { Phrases } from '../../ui/Phrases';
import { useRemovalFocus } from '../../ui/removalFocus';
import { Screen } from '../../ui/Screen';
import { toast } from '../../ui/toast';
import { NavBar } from '../../ui/TopBar';

/**
 * The accounts I blocked, `/more/blocked` (spec 6.5), where the block confirms point
 * ("เพิ่มเติม › บัญชีที่บล็อก"): each with "ยกเลิกการบล็อก". Lifting a block does not make us friends
 * again, which the note under the list says in the friend page's words.
 */
export function Blocked() {
  const nav = useNav();
  const { refreshRooms } = useRooms();
  const { lists, failed, reload } = useFriendLists();
  const list = useRef<HTMLUListElement>(null);
  const refocus = useRemovalFocus(list);
  const blocked = useMemo(() => sortPeople(lists?.blocked ?? []), [lists]);

  async function unblock(p: Peer) {
    try {
      await api.unblockUser(p.userId);
    } catch (err) {
      toast(apiErrorText(err), { action: { label: 'ลองใหม่', onAction: () => void unblock(p) } });
      return;
    }
    toast(`ยกเลิกการบล็อก ${p.profileName || p.username} แล้ว`);
    refocus(p.userId);
    // The room with them stays closed (we're not friends): its row and page read the new state.
    await Promise.all([reload(), refreshRooms()]);
  }

  let body;
  if (lists === null) {
    body = failed ? (
      <div className="flex flex-col items-center px-[32px] py-[48px] text-center">
        <h2 className="text-title font-bold text-ink">โหลดรายชื่อไม่สำเร็จ</h2>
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
  } else if (blocked.length === 0) {
    body = (
      <div className="pt-[12dvh]">
        <EmptyState icon={ShieldBan} title="ยังไม่ได้บล็อกใคร" body="บล็อกได้จากหน้าของเพื่อน หรือจากคำขอเป็นเพื่อน" />
      </div>
    );
  } else {
    body = (
      <section aria-labelledby="blocked-count">
        <h2 id="blocked-count" className="px-[16px] pt-[12px] pb-[4px] text-caption font-bold text-sub">
          บล็อกไว้ {blocked.length} คน
        </h2>
        <ul ref={list}>
          {blocked.map((p) => (
            <li key={p.userId} data-key={p.userId}>
              <ListRow
                leading={<Avatar name={p.profileName} avatarId={p.avatarId} size={48} />}
                title={<span className="block truncate">{p.profileName}</span>}
                subtitle={p.username}
                trailing={<Button kind="secondary" size="sm" label="ยกเลิกการบล็อก" aria-label={`ยกเลิกการบล็อก ${p.profileName}`} onClick={() => unblock(p)} />}
              />
            </li>
          ))}
        </ul>
        <p className="px-[16px] pt-[8px] text-caption text-sub">
          <Phrases text={UNBLOCK_NOTE} />
        </p>
      </section>
    );
  }

  return <Screen bar={<NavBar onBack={nav.back} title="บัญชีที่บล็อก" />}>{body}</Screen>;
}
