import { useEffect, useRef } from 'react';
import { PINS_MAX } from '@/shared/limits';
import type { PinRef } from '@/shared/protocol';
import { pinText } from '../../lib/pins';
import { short } from '../../lib/room';
import { useRoomActions } from '../../rooms';
import { isUnsent, pinnedMessage, type RoomState } from '../../store';
import { useConfirm } from '../../ui/confirm';

/**
 * Pinning from the message menu. With three pins already it asks before the one held longest goes, as that
 * may be the other person's. The server has the last word: when the pins changed meanwhile it asks again
 * with the ones there are now, and never takes away a pin the question did not name.
 */
export function usePinActions(o: { roomId: string; state: RoomState | undefined; meId: string; peerName: string }) {
  const { roomId, state } = o;
  const confirm = useConfirm();
  const { currentRoom, pin: send, unpin } = useRoomActions();
  /** The question on screen: the messages it is about, and how to take it back. */
  const asking = useRef<{ ids: string[]; stop: AbortController } | null>(null);

  // A message in the question was unsent: its words must leave the screen with it.
  useEffect(() => {
    if (state && asking.current?.ids.some((id) => isUnsent(state, id))) asking.current.stop.abort();
  }, [state]);
  useEffect(() => () => asking.current?.stop.abort(), [roomId]);

  async function mayReplace(id: string, oldest: PinRef): Promise<boolean> {
    const now = currentRoom(roomId);
    const words = short(pinText(now && pinnedMessage(now, oldest.messageId)), 60);
    const by = oldest.by === o.meId ? 'คุณ' : ` ${o.peerName} `;
    const stop = new AbortController();
    asking.current = { ids: [id, oldest.messageId], stop };
    // The dialog hands focus back to what had it: the bubble, not the menu item that is about to go.
    document.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    try {
      const answer = await confirm({
        title: `ปักครบ ${PINS_MAX} ข้อความแล้ว`,
        // A link has nowhere to break: without this it runs out of the dialog.
        body: <span className="[overflow-wrap:anywhere]">{`แทนหมุดเก่าสุด “${words}” ที่${by}ปักไว้ไหม ข้อความนี้ยังอยู่ในแชท แต่หมุดจะหายจากทั้งสองเครื่อง`}</span>,
        confirmLabel: 'แทนหมุดนี้',
        cancelLabel: 'ยกเลิก',
        focus: 'cancel',
        signal: stop.signal,
      });
      return answer === true;
    } finally {
      asking.current = null;
    }
  }

  async function pin(id: string): Promise<void> {
    for (let full = false; ; full = true) {
      const items = currentRoom(roomId)?.pins?.items ?? [];
      const oldest = items[0];
      const ask = full || (items.length >= PINS_MAX && !items.some((p) => p.messageId === id));
      if (ask && (!oldest || !(await mayReplace(id, oldest)))) return;
      if ((await send(roomId, id, ask ? oldest!.messageId : undefined)) !== 'full') return;
    }
  }

  return { pin: (id: string) => void pin(id), unpin: (id: string) => void unpin(roomId, id) };
}
