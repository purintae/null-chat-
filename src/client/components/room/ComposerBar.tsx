import { Pencil, X } from 'lucide-react';
import { serverNow } from '../../clock';
import { timeLabel } from '../../lib/schedule';
import { Button } from '../../ui/Button';

/** Describes the composer while it replies or edits: the field points at it with aria-describedby. */
export const COMPOSER_CONTEXT_ID = 'composer-context';

/**
 * The bar over the composer while it replies (D9: "ตอบกลับ <name>" and one line of the original,
 * with an ink bar as in the bubble's quote) or edits (D11: a pencil and "กำลังแก้ไขข้อความ", or when it
 * goes out, for a message that still waits), on
 * `surface`, 16 px corners. ✕ (or Escape in the field) cancels. It is part of the floating composer,
 * so the list's bottom padding grows with it and the latest message stays in view.
 */
export function ComposerBar({ replyTo, editing, onCancel }: { replyTo: { name: string; text: string } | null; editing: { sendAt?: number } | null; onCancel(): void }) {
  if (editing) {
    return (
      <div className="flex min-h-[40px] items-center gap-2 rounded-[16px] bg-surface py-1 pr-1 pl-[14px] text-ink">
        <Pencil aria-hidden className="size-5 shrink-0" />
        {/* On a second line when the text is large: the time must not be cut off. */}
        <p id={COMPOSER_CONTEXT_ID} className="min-w-0 flex-1 text-caption font-bold">
          {editing.sendAt === undefined ? 'กำลังแก้ไขข้อความ' : `แก้ข้อความที่รอส่ง · ${timeLabel(editing.sendAt, serverNow())}`}
        </p>
        <Button kind="ghost" size="sm" iconOnly icon={X} label="ยกเลิกการแก้ไข" onClick={onCancel} />
      </div>
    );
  }
  if (!replyTo) return null;
  return (
    <div className="flex items-center gap-2 rounded-[16px] bg-surface py-2 pr-1 pl-[14px]">
      <span aria-hidden className="w-[3px] shrink-0 self-stretch rounded-[2px] bg-ink" />
      <p id={COMPOSER_CONTEXT_ID} className="flex min-w-0 flex-1 flex-col text-caption">
        <span className="truncate font-bold text-ink">ตอบกลับ {replyTo.name}</span>
        <span className="truncate text-sub">{replyTo.text}</span>
      </p>
      <Button kind="ghost" size="sm" iconOnly icon={X} label="ยกเลิกการตอบกลับ" onClick={onCancel} />
    </div>
  );
}
