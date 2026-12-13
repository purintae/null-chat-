import { Lock } from 'lucide-react';
import type { Peer } from '@/shared/types';
import { api } from '../api';
import { apiErrorText } from '../copy';
import { requestLooksSent } from '../lib/friends';
import { useRoomActions } from '../rooms';
import { Button } from '../ui/Button';
import { Phrases } from '../ui/Phrases';
import { toast } from '../ui/toast';

/**
 * In place of the composer once the room is closed (spec 7.2, Figma D12): a `surface` sheet with a
 * lock and one way forward. When I blocked the peer, I can unblock. Every other case (either side
 * unfriended, or the peer blocked me) reads the same and offers a friend request, so the bar never
 * tells me I was blocked; a request to someone who blocked me vanishes and still says "ส่งคำขอแล้ว".
 */
export function ClosedRoomBar({ peer, peerName, blockedByMe }: { peer: Peer | null; peerName: string; blockedByMe: boolean }) {
  const { refreshRooms } = useRoomActions();
  // A deleted account has no username: nobody to unblock or ask.
  const gone = !peer || peer.username === '';

  async function unblock() {
    if (!peer) return;
    try {
      await api.unblockUser(peer.userId);
      await refreshRooms();
    } catch (err) {
      toast(apiErrorText(err));
    }
  }

  async function request() {
    if (!peer) return;
    try {
      await api.requestFriend(peer.username);
    } catch (err) {
      // The same answer as for a request that went through (as on the add-friend form), unless it truly failed.
      if (!requestLooksSent(err)) {
        toast(apiErrorText(err));
        return;
      }
    }
    toast('ส่งคำขอแล้ว');
  }

  let text: string;
  let action = null;
  if (gone) {
    text = 'บัญชีนี้ถูกลบแล้ว ส่งข้อความไม่ได้';
  } else if (blockedByMe) {
    text = `คุณบล็อก ${peerName} อยู่ ส่งข้อความไม่ได้`;
    action = <Button kind="secondary" size="md" label="ยกเลิกการบล็อก" onClick={unblock} />;
  } else {
    text = 'ยังไม่ได้เป็นเพื่อนกัน ส่งคำขอเป็นเพื่อนเพื่อคุยต่อ';
    action = <Button kind="secondary" size="md" label="ส่งคำขอ" onClick={request} />;
  }

  return (
    <div className="flex flex-col items-center gap-[10px] rounded-[20px] bg-surface px-4 py-[14px] text-center">
      <p className="flex items-start justify-center gap-2 text-secondary text-ink">
        <Lock aria-hidden className="mt-[3px] size-[16px] shrink-0" />
        <span>
          <Phrases text={text} />
        </span>
      </p>
      {action}
    </div>
  );
}
