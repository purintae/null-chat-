import { useCallback, useEffect, useReducer, type ReactNode } from 'react';
import { copyText } from '../../lib/clipboard';
import { canForward, canPin, menuReducer, messageActions, type MenuState } from '../../lib/messageActions';
import type { LocalMessage } from '../../store';
import { useConfirm } from '../../ui/confirm';
import { toast } from '../../ui/toast';
import { MessageMenu } from '../MessageMenu';

const FAILED = 'ทำไม่สำเร็จ ลองอีกครั้ง';
/** A closing menu is gone after this long even if its fade-out never reports back. */
const CLOSED_AFTER_MS = 600;

/**
 * A room's message menu (spec 7.2, D8, D10): which message it is open on, the haze over the room
 * while it is, and what each choice does. Reply and edit are handed to the room (they belong to the
 * composer); copy and unsend happen here.
 */
export function useMessageMenu(o: {
  messages: ReadonlyMap<string, LocalMessage>;
  meId: string;
  peerName: string;
  roomOpen: boolean;
  onReply(id: string): void;
  onForward?(id: string): void;
  /** The room's pins, while they may be changed: the room is open, online, and its pins are known. */
  pins?: { has(id: string): boolean; pin(id: string): void; unpin(id: string): void };
  onEdit(id: string, text: string): void;
  /** False when it could not be sent (offline). */
  unsend(id: string): boolean;
}): { liftedId: string | null; openMenu(id: string, anchor: HTMLElement): void; overlay: ReactNode } {
  const confirm = useConfirm();
  const [menu, dispatch] = useReducer(menuReducer<HTMLElement>, null as MenuState<HTMLElement>);
  const message = menu ? o.messages.get(menu.id) : undefined;
  const mine = message?.senderId === o.meId;
  const actions = message ? messageActions(message, { mine, roomOpen: o.roomOpen }) : null;

  const openMenu = useCallback((id: string, anchor: HTMLElement) => dispatch({ type: 'open', id, anchor }), []);

  // The message went away under the menu (unsent from elsewhere, the room reloaded): close it.
  const menuId = menu?.id;
  const gone = menu?.open === true && (!message || message.deletedAt !== null);
  const missing = !message;
  useEffect(() => {
    if (!gone || menuId === undefined) return;
    dispatch({ type: 'close', id: menuId });
    if (missing) dispatch({ type: 'closed', id: menuId });
  }, [gone, missing, menuId]);

  // A closing menu leaves once its fade-out is over (`onClosed`), or after CLOSED_AFTER_MS at most:
  // one left mounted would hold on to the page's press-outside listener.
  const closing = menu !== null && !menu.open;
  useEffect(() => {
    if (!closing || menuId === undefined) return;
    const t = setTimeout(() => dispatch({ type: 'closed', id: menuId }), CLOSED_AFTER_MS);
    return () => clearTimeout(t);
  }, [closing, menuId]);

  async function askUnsend(id: string, anchor: HTMLElement) {
    // The dialog hands focus back to what had it when it was asked: the bubble, not the menu item
    // that is about to go.
    anchor.focus({ preventScroll: true });
    const answer = await confirm({
      title: 'ยกเลิกส่งข้อความนี้?',
      body: `ข้อความจะหายจากทุกเครื่อง ${o.peerName} จะเห็นว่า "ยกเลิกข้อความแล้ว" แต่แจ้งเตือนที่ไปถึงแล้วอาจยังค้างอยู่`,
      confirmLabel: 'ยกเลิกส่ง',
      cancelLabel: 'เก็บไว้',
      focus: 'cancel',
    });
    if (answer === true && !o.unsend(id)) toast(FAILED);
  }

  const lifted = menu?.open ? menu.id : null;
  const pins = message && canPin(message) ? o.pins : undefined;
  const pinned = menu !== null && !!pins?.has(menu.id);
  const overlay = (
    <>
      {/* The haze (spec 7.2, R5): the room behind the lifted bubble, header and composer included. */}
      <div
        aria-hidden
        className={`absolute inset-0 z-20 bg-bg/60 backdrop-blur-sm transition-[opacity,visibility] duration-150 ease-out motion-reduce:transition-none ${
          lifted ? 'visible opacity-100' : 'invisible opacity-0'
        }`}
      />
      {menu && message && actions && (
        <MessageMenu
          key={menu.id}
          anchor={menu.anchor}
          message={message}
          open={menu.open}
          mine={mine}
          canReply={actions.reply}
          canCopy={actions.copy}
          canEdit={actions.edit}
          canUnsend={actions.unsend}
          onReply={() => o.onReply(menu.id)}
          onForward={message && canForward(message) && o.onForward ? () => o.onForward?.(menu.id) : undefined}
          onCopy={() => void copyText(message.text ?? '').then((ok) => toast(ok ? 'คัดลอกแล้ว' : FAILED))}
          pinned={pinned}
          onPin={pins && (() => (pinned ? pins.unpin(menu.id) : pins.pin(menu.id)))}
          onEdit={() => o.onEdit(menu.id, message.text ?? '')}
          onUnsend={() => void askUnsend(menu.id, menu.anchor)}
          onClose={() => dispatch({ type: 'close', id: menu.id })}
          onClosed={() => dispatch({ type: 'closed', id: menu.id })}
        />
      )}
    </>
  );

  return { liftedId: lifted, openMenu, overlay };
}
