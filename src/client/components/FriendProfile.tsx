import { Ban, BellOff, Copy, MessageCircle, RefreshCw, Undo2, UserMinus, UserPlus, type LucideIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { Peer } from '@/shared/types';
import { api } from '../api';
import { apiErrorText, peerDisplayName, UNBLOCK_NOTE } from '../copy';
import { copyText } from '../lib/clipboard';
import { findPerson, firstName, friendActions, requestLooksSent, standingOf, type FriendAction, type Standing } from '../lib/friends';
import { useNav } from '../nav/NavProvider';
import { useRoomActions, useRoomsList } from '../rooms';
import { useFriendLists } from '../useFriendLists';
import { Avatar } from '../ui/Avatar';
import { Button, FOCUS_RING } from '../ui/Button';
import { useConfirm } from '../ui/confirm';
import { ListRow } from '../ui/ListRow';
import { Loading } from '../ui/LoadError';
import { Phrases } from '../ui/Phrases';
import { SwitchRow } from '../ui/Switch';
import { toast } from '../ui/toast';

const MUTE = 'ปิดแจ้งเตือนห้องนี้';
/** How long a focus handoff waits for the page to show the change before it is dropped. */
const FOCUS_AFTER_MS = 1500;
const ACTION: Record<FriendAction, { label: string; icon: LucideIcon; danger?: true }> = {
  remove: { label: 'ลบเพื่อน', icon: UserMinus },
  request: { label: 'ส่งคำขออีกครั้ง', icon: UserPlus },
  block: { label: 'บล็อก', icon: Ban, danger: true },
  unblock: { label: 'ยกเลิกการบล็อก', icon: Undo2 },
};

/**
 * Under the group (spec 6.4): what blocking does (only where "บล็อก" is offered), or, once
 * blocked, what lifting it does not do.
 */
function explanation(standing: Standing, peer: Peer): string | null {
  if (standing === 'friend') {
    return `บล็อกแล้ว ${firstName(peer.profileName)} จะส่งข้อความหรือคำขอเป็นเพื่อนถึงคุณไม่ได้ ห้องแชทเดิมยังเปิดอ่านได้ แต่แก้ไขหรือยกเลิกข้อความในห้องนั้นไม่ได้`;
  }
  if (standing === 'blocked') return UNBLOCK_NOTE;
  return null;
}

/**
 * Everything on a friend's page under its header (spec 6.4, Figma 05): avatar 96, the name, the
 * username (tap to copy), presence, "แชท", then one group: mute this room, and remove / block, each
 * confirmed. A closed room is still readable, so "แชท" stays; its actions turn into "ยกเลิกการบล็อก"
 * (a block I made) or "ส่งคำขออีกครั้ง" (every other closed room, so being blocked never shows). A
 * deleted account has no actions.
 *
 * `inPanel`: the room's right panel on the desktop (desktop spec 5.4). The room is open beside it,
 * so there is no "แชท", and the panel's own heading is the h2, so the name (and the states' headings)
 * are h3 under it instead of the page's h1.
 */
export function FriendProfile({ userId, inPanel }: { userId: string; inPanel: boolean }) {
  const nav = useNav();
  const { rooms, roomsError, isOnline } = useRoomsList();
  const { refreshRooms, setNotify } = useRoomActions();
  const { lists, failed, reload } = useFriendLists();
  const confirm = useConfirm();
  const busy = useRef(false);
  const group = useRef<HTMLUListElement>(null);
  /**
   * After an action changes where I stand, focus moves to the group's first row (the one I pressed
   * is gone). Dropped if the page does not change soon, so a later change elsewhere never takes focus.
   */
  const focusAfter = useRef<{ from: Standing } | null>(null);

  const found = findPerson(userId, rooms, lists);
  const standing = found ? standingOf(found.peer, found.room, lists) : null;

  useEffect(() => {
    if (standing === null || focusAfter.current === null || focusAfter.current.from === standing) return;
    focusAfter.current = null;
    group.current?.querySelector<HTMLElement>('li[data-action] button')?.focus({ preventScroll: true });
  }, [standing]);

  const Heading = inPanel ? 'h3' : 'h1';

  if (!found || standing === null) {
    const loading = (rooms === null && !roomsError) || (lists === null && !failed);
    let body;
    if (loading) {
      body = <Loading />;
    } else if ((rooms === null && roomsError) || (lists === null && failed)) {
      body = (
        <div className="flex flex-col items-center px-[32px] py-[48px] text-center">
          <Heading className="text-title font-bold text-ink">โหลดไม่สำเร็จ</Heading>
          <p className="mt-[4px] text-secondary text-sub">ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง</p>
          <div className="mt-[24px]">
            <Button kind="secondary" size="md" icon={RefreshCw} label="ลองใหม่" onClick={() => Promise.all([refreshRooms(), reload()])} />
          </div>
        </div>
      );
    } else {
      // Only what this device knows: an id that is no friend and shares no room reads as not found.
      body = <Heading className="px-[32px] py-[48px] text-center text-secondary font-normal text-sub">ไม่พบรายชื่อนี้</Heading>;
    }
    return body;
  }

  const { peer, room } = found;
  const name = peerDisplayName(peer);
  const deleted = standing === 'deleted';
  // Presence only while friends, as in the room's header: a closed room shows none.
  const online = standing === 'friend' && isOnline(peer);
  const roomId = room?.id ?? peer.roomId;
  const actions = friendActions(standing);
  const note = explanation(standing, peer);

  async function copyUsername() {
    toast((await copyText(peer.username)) ? 'คัดลอกแล้ว' : 'ทำไม่สำเร็จ ลองอีกครั้ง');
  }

  function openChat() {
    if (!roomId) return;
    // Opened from this room's title: back to it, rather than the same room stacked twice.
    if (nav.below?.name === 'room' && nav.below.roomId === roomId) nav.back();
    else nav.push({ name: 'room', roomId });
  }

  /** Runs a change, then reloads what the page shows; a failure offers a retry (spec 12). */
  async function change(call: () => Promise<unknown>, from: Standing) {
    // Set first: the server's friends.changed frame can refresh the page before the call returns.
    const handoff = { from };
    focusAfter.current = handoff;
    const drop = () => {
      if (focusAfter.current === handoff) focusAfter.current = null;
    };
    try {
      await call();
    } catch (err) {
      drop();
      toast(apiErrorText(err), { action: { label: 'ลองใหม่', onAction: () => void change(call, from) } });
    }
    await Promise.all([refreshRooms(), reload()]);
    // The refresh is in; once it has had time to render, a page that did not change keeps its focus.
    setTimeout(drop, FOCUS_AFTER_MS);
  }

  async function act(action: FriendAction) {
    if (busy.current || standing === null) return;
    busy.current = true;
    const who = peer.profileName || peer.username;
    try {
      switch (action) {
        case 'remove': {
          const answer = await confirm({
            title: `ลบ ${who} ออกจากเพื่อน?`,
            body: 'ห้องแชทเดิมยังเปิดอ่านได้ แต่ส่งข้อความไม่ได้จนกว่าจะเป็นเพื่อนกันใหม่',
            confirmLabel: 'ลบเพื่อน',
            cancelLabel: 'ยกเลิก',
          });
          if (answer === true) await change(() => api.removeFriend(peer.userId), standing);
          break;
        }
        case 'block': {
          const answer = await confirm({
            title: `บล็อก ${who}?`,
            body: (
              <>
                เขาจะส่งคำขอเป็นเพื่อนหรือข้อความถึงคุณไม่ได้ ห้องแชทเดิมยังเปิดอ่านได้ และยกเลิกการบล็อกได้ที่หน้านี้ หรือใน{' '}
                <span className="whitespace-nowrap">เพิ่มเติม › บัญชีที่บล็อก</span>
              </>
            ),
            confirmLabel: 'บล็อก',
            cancelLabel: 'ยกเลิก',
          });
          if (answer === true) await change(() => api.blockUser(peer.userId), standing);
          break;
        }
        case 'unblock':
          await change(() => api.unblockUser(peer.userId), standing);
          break;
        case 'request':
          try {
            await api.requestFriend(peer.username);
          } catch (err) {
            // The same "sent" whether or not it went through (spec 6.3); only no answer at all is an error.
            if (!requestLooksSent(err)) {
              toast(apiErrorText(err));
              break;
            }
          }
          toast('ส่งคำขอแล้ว');
          void reload();
          break;
      }
    } finally {
      busy.current = false;
    }
  }

  return (
    <>
      <div className="flex flex-col items-center px-[16px] pt-[8px] text-center">
        {/* The avatar's own "ออนไลน์" is hidden: the presence line below says it once. */}
        <div aria-hidden>
          <Avatar name={deleted ? '' : peer.profileName} avatarId={deleted ? null : peer.avatarId} size={96} online={online} />
        </div>
        <Heading className="mt-[4px] max-w-full text-title-lg font-bold text-ink [overflow-wrap:anywhere]">{name}</Heading>
        {!deleted && (
          <button
            type="button"
            onClick={() => void copyUsername()}
            aria-label={`คัดลอก ${peer.username}`}
            className={`inline-flex min-h-[32px] cursor-pointer items-center gap-[4px] rounded-full px-[12px] text-secondary text-sub hover:bg-chip active:bg-chip ${FOCUS_RING}`}
          >
            {peer.username}
            <Copy aria-hidden className="size-[16px] shrink-0" />
          </button>
        )}
        {/* The line keeps its height while offline, so "แชท" doesn't jump when presence changes. */}
        {standing === 'friend' && (
          <p className="flex min-h-[18px] items-center gap-[4px] text-caption text-sub">
            {online && (
              <>
                <span aria-hidden className="size-[8px] rounded-full bg-online" />
                ออนไลน์
              </>
            )}
          </p>
        )}
        {roomId && !inPanel && (
          <div className="pt-[12px]">
            <Button icon={MessageCircle} label="แชท" onClick={openChat} />
          </div>
        )}
      </div>

      {!deleted && (room || actions.length > 0) && (
        <section aria-label="ตัวเลือก" className="px-[16px] pt-[24px]">
          <ul ref={group} className="divide-y divide-line overflow-hidden rounded-[16px] bg-surface">
            {room && (
              <li>
                <SwitchRow icon={<BellOff aria-hidden />} label={MUTE} checked={room.notify === 'none'} onChange={(on) => void setNotify(room.id, on ? 'none' : 'all')} />
              </li>
            )}
            {actions.map((action) => {
              const { label, icon: Icon, danger } = ACTION[action];
              return (
                <li key={action} data-action={action}>
                  <ListRow leading={<Icon aria-hidden />} title={label} danger={danger} onClick={() => void act(action)} />
                </li>
              );
            })}
          </ul>
          {note && (
            <p className="mt-[8px] text-caption text-sub">
              <Phrases text={note} />
            </p>
          )}
        </section>
      )}
    </>
  );
}
