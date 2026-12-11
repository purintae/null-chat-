import { ArrowUp, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { MESSAGE_MAX } from '@/shared/limits';
import { canSubmit, counterVisible, enterSends, fitTextarea } from '../lib/room';
import { Button, FOCUS_RING } from '../ui/Button';

interface Props {
  /** 'offline': the field still takes text but the send button is off until the device is back (spec 12). */
  disabledReason: 'offline' | null;
  /** The room's summary is not known yet (so neither is canSend): the field and send wait. */
  waiting: boolean;
  /** Set while replying: name and short text of the original. */
  replyTo: { name: string; text: string } | null;
  /** Set while editing one of my messages. */
  editing: { id: string; text: string } | null;
  onSend(text: string): boolean;
  onEdit(id: string, text: string): boolean;
  onCancel(): void;
  onTyping(): void;
}

/** Enter sends only where there is a mouse or trackpad (spec 7.2); asked at each key, as a laptop can gain a touch screen. */
function finePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
}

/**
 * The composer (spec 7.2, Figma 02): a plain textarea (the kit has none) on `field` with a
 * `field-stroke` border, radius 24, 48 px and growing to about five lines, and the tinted glass send button.
 * Its text is at least 16 px, or iOS zooms the page when it takes focus.
 */
export function Composer({ disabledReason, waiting, replyTo, editing, onSend, onEdit, onCancel, onTyping }: Props) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  const editingId = editing?.id;
  const editingText = editing?.text;
  useEffect(() => {
    if (editingId !== undefined) {
      setText(editingText ?? '');
      area.current?.focus();
    }
  }, [editingId, editingText]);
  const replyKey = replyTo?.text;
  useEffect(() => {
    if (replyKey !== undefined) area.current?.focus();
  }, [replyKey]);

  // Grow with the text, up to five lines; then it scrolls inside.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    const s = getComputedStyle(el);
    const fit = fitTextarea({
      scrollHeight: el.scrollHeight,
      lineHeight: parseFloat(s.lineHeight) || 24,
      padding: parseFloat(s.paddingTop) + parseFloat(s.paddingBottom),
      border: parseFloat(s.borderTopWidth) + parseFloat(s.borderBottomWidth),
    });
    el.style.height = `${fit.height}px`;
    el.style.overflowY = fit.scrolls ? 'auto' : 'hidden';
  }, [text]);

  const sendable = canSubmit({ text, offline: disabledReason === 'offline', waiting });
  const tooLong = text.length > MESSAGE_MAX;

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!sendable) return;
    setError(null);
    const ok = editing ? onEdit(editing.id, text) : onSend(text);
    if (ok) setText('');
    else setError('ส่งไม่ได้ในตอนนี้ ลองอีกครั้ง');
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (enterSends({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode }, finePointer())) {
      e.preventDefault();
      submit();
    }
  }

  function cancel() {
    setText('');
    setError(null);
    onCancel();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      {(replyTo || editing) && (
        <div className="flex items-center gap-2 rounded-2xl bg-surface py-1 pr-1 pl-[14px] text-caption text-ink">
          <p className="min-w-0 flex-1 truncate">{editing ? 'กำลังแก้ไขข้อความ' : `ตอบกลับ ${replyTo!.name}: ${replyTo!.text}`}</p>
          <Button kind="ghost" size="sm" iconOnly icon={X} label={editing ? 'ยกเลิกการแก้ไข' : 'ยกเลิกการตอบกลับ'} onClick={cancel} />
        </div>
      )}
      {counterVisible(text.length) && (
        <p className={`self-end px-2 text-meta ${tooLong ? 'text-danger' : 'text-sub'}`}>
          {text.length}/{MESSAGE_MAX}
        </p>
      )}
      <div className="flex items-end gap-2">
        <label htmlFor="composer" className="sr-only">
          ข้อความ
        </label>
        <textarea
          id="composer"
          ref={area}
          value={text}
          rows={1}
          disabled={waiting}
          placeholder="พิมพ์ข้อความ"
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value.trim() && !editing) onTyping();
          }}
          onKeyDown={onKeyDown}
          className={`block min-h-[48px] min-w-0 flex-1 resize-none rounded-[24px] border border-field-stroke bg-field px-[18px] py-[11px] text-[length:max(16px,1rem)] leading-[1.412] text-ink placeholder:text-placeholder disabled:cursor-not-allowed disabled:bg-surface ${FOCUS_RING}`}
        />
        <Button
          type="submit"
          kind="primary"
          size="lg"
          iconOnly
          icon={ArrowUp}
          label="ส่ง"
          disabled={!sendable}
          // Keep the focus (and so the phone's keyboard) in the field when the button is pressed.
          onMouseDown={(e) => e.preventDefault()}
        />
      </div>
      {error && (
        <p role="alert" className="px-2 text-caption text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
