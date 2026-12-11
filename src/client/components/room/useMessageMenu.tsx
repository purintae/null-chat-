import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { copyText } from '../../lib/clipboard';
import { messageActions } from '../../lib/messageActions';
import type { LocalMessage } from '../../store';
import { useConfirm } from '../../ui/confirm';
import { toast } from '../../ui/toast';
import { MessageMenu } from '../MessageMenu';

const FAILED = 'ทำไม่สำเร็จ ลองอีกครั้ง';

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
  onEdit(id: string, text: string): void;
  /** False when it could not be sent (offline). */
  unsend(id: string): boolean;
}): { liftedId: string | null; openMenu(id: string, anchor: HTMLElement): void; overlay: ReactNode } {
  const confirm = useConfirm();
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement; open: boolean } | null>(null);
  const message = menu ? o.messages.get(menu.id) : undefined;
  const mine = message?.senderId === o.meId;
  const actions = message ? messageActions(message, { mine, roomOpen: o.roomOpen }) : null;

  const openMenu = useCallback((id: string, anchor: HTMLElement) => setMenu({ id, anchor, open: true }), []);
  const close = useCallback(() => setMenu((m) => (m?.open ? { ...m, open: false } : m)), []);

  // The message went away under the menu (unsent from elsewhere, the room reloaded): close it.
  const gone = menu?.open === true && (!message || message.deletedAt !== null);
  const missing = !message;
  useEffect(() => {
    if (!gone) return;
    if (missing) setMenu(null);
    else close();
  }, [gone, missing, close]);

  async function askUnsend(id: string, anchor: HTMLElement) {
    // The dialog hands focus back to what had it when it was asked: the bubble, not the menu item
    // that is about to go.
    anchor.focus({ preventScroll: true });
    const answer = await confirm({
      title: 'ยกเลิกส่งข้อความนี้?',
      body: `ข้อความจะหายจากทุกเครื่อง ${o.peerName} จะเห็นว่า "ยกเลิกข้อความแล้ว" แต่แจ้งเตือนที่ไปถึงแล้วอาจยังค้างอยู่`,
      confirmLabel: 'ยกเลิกส่ง',
      cancelLabel: 'เก็บไว้',
      destructive: 'confirm',
      focus: 'cancel',
    });
    if (answer === true && !o.unsend(id)) toast(FAILED);
  }

  const lifted = menu?.open ? menu.id : null;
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
          open={menu.open}
          mine={mine}
          canReply={actions.reply}
          canCopy={actions.copy}
          canChange={actions.edit}
          onReply={() => o.onReply(menu.id)}
          onCopy={() => void copyText(message.text ?? '').then((ok) => toast(ok ? 'คัดลอกแล้ว' : FAILED))}
          onEdit={() => o.onEdit(menu.id, message.text ?? '')}
          onUnsend={() => void askUnsend(menu.id, menu.anchor)}
          onClose={close}
          onClosed={() => setMenu((m) => (m && !m.open ? null : m))}
        />
      )}
    </>
  );

  return { liftedId: lifted, openMenu, overlay };
}
