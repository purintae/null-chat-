import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Send, X } from 'lucide-react';
import { MESSAGE_MAX } from '@/shared/limits';

interface Props {
  canSend: boolean;
  /** Set while replying: name and short text of the original. */
  replyTo: { name: string; text: string } | null;
  /** Set while editing one of my messages. */
  editing: { id: string; text: string } | null;
  onSend(text: string): boolean;
  onEdit(id: string, text: string): boolean;
  onCancel(): void;
  onTyping(): void;
}

export function Composer({ canSend, replyTo, editing, onSend, onEdit, onCancel, onTyping }: Props) {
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

  if (!canSend) {
    return (
      <p role="status" className="border-t border-neutral-200 p-4 text-center text-neutral-500">
        ส่งข้อความไม่ได้
      </p>
    );
  }

  const trimmed = text.trim();
  const tooLong = text.length > MESSAGE_MAX;
  const ready = trimmed.length > 0 && !tooLong;

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!ready) return;
    setError(null);
    const ok = editing ? onEdit(editing.id, text) : onSend(text);
    if (ok) setText('');
    else setError('ส่งไม่ได้ในตอนนี้ ลองอีกครั้ง');
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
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
    <form onSubmit={submit} className="border-t border-neutral-200 p-2">
      {(replyTo || editing) && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-md bg-neutral-100 px-3 py-2 text-sm">
          <p className="min-w-0 truncate">
            {editing ? 'กำลังแก้ไขข้อความ' : `ตอบกลับ ${replyTo!.name}: ${replyTo!.text}`}
          </p>
          <button type="button" onClick={cancel} aria-label="ยกเลิก" className="shrink-0 rounded p-1">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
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
          placeholder="พิมพ์ข้อความ"
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value.trim() && !editing) onTyping();
          }}
          onKeyDown={onKeyDown}
          className="max-h-40 min-h-10 flex-1 resize-none rounded-md border border-neutral-300 px-3 py-2 text-base"
        />
        <button
          type="submit"
          disabled={!ready}
          aria-label="ส่ง"
          className="rounded-md bg-black p-3 text-white disabled:opacity-40"
        >
          <Send size={18} aria-hidden="true" />
        </button>
      </div>
      {(tooLong || text.length > MESSAGE_MAX - 200) && (
        <p className={`mt-1 text-xs ${tooLong ? 'text-red-600' : 'text-neutral-500'}`}>
          {text.length}/{MESSAGE_MAX}
        </p>
      )}
      <p role="alert" className="min-h-4 text-xs text-red-600">
        {error}
      </p>
    </form>
  );
}
