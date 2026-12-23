import { ArrowUp, Check } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MutableRefObject } from 'react';
import { MESSAGE_MAX } from '@/shared/limits';
import type { PreparedFile } from '../files/resize';
import { dropEmptyItem, listBreak, type ListBreak } from '../lib/listLines';
import { refusalToasts, type Refused } from '../lib/media';
import { canSubmit, composerMaxLines, counterVisible, enterSends, fitTextarea } from '../lib/room';
import { useDraft } from '../local/drafts';
import { Button, FOCUS_RING } from '../ui/Button';
import { toast } from '../ui/toast';
import { subscribeScreenSize } from '../ui/useShortScreen';
import { AttachButton, AttachTray, useTray } from './AttachPicker';
import { COMPOSER_CONTEXT_ID, ComposerBar } from './room/ComposerBar';

interface Props {
  /** The room whose draft the field holds (spec 7.3). */
  roomId: string;
  /** 'offline': the field still takes text but the send button is off until the device is back (spec 12). */
  disabledReason: 'offline' | null;
  /** The room's summary is not known yet (so neither is canSend): the field and send wait. */
  waiting: boolean;
  /** Set while replying: the original's id, and its name and short text (which can come later, or change). */
  replyTo: { id: string; name: string; text: string } | null;
  /** Set while editing one of my messages. */
  editing: { id: string; text: string } | null;
  onSend(text: string): boolean;
  /** Sends the tray's files with the text; says which files the outbox refused. */
  onSendFiles(files: PreparedFile[], text: string): { refused: Refused[] };
  onEdit(id: string, text: string): boolean;
  /** Ends the reply or the edit (✕ on the bar, or Escape in the field). */
  onCancel(): void;
  onTyping(): void;
  /** Filled with the tray's add while the composer is mounted, so a file dropped on the room joins the tray shown here. */
  addFiles?: MutableRefObject<((files: File[]) => void) | null>;
}

/** A touch that moves farther than this (px) between down and up is a drag, not a tap. */
const TAP_SLOP = 10;

/** Enter sends only where there is a mouse or trackpad (spec 7.2); asked at each key, as a laptop can gain a touch screen. */
function finePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
}

/** Puts `text` over `[start, end)` as if it were typed, so the browser's undo still works; by hand where it has no such command. */
function typeOver(el: HTMLTextAreaElement, text: string, start: number, end: number): void {
  el.setSelectionRange(start, end);
  if (text === '' ? document.execCommand?.('delete') : document.execCommand?.('insertText', false, text)) return;
  el.setRangeText(text, start, end, 'end');
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

const isNewLine = (e: InputEvent) => !e.isComposing && (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph');

/**
 * The composer (spec 7.2, Figma 02): a plain textarea (the kit has none) on `field` with a
 * `field-stroke` border, radius 24, 48 px and growing to about five lines, and the tinted glass send button.
 * Its text is at least 16 px, or iOS zooms the page when it takes focus.
 * What is typed is the room's draft (spec 7.3): kept on the device, back after leaving the room or
 * closing the app, gone once sent (text or files) or emptied. Editing (D11) puts the message's text in
 * the field and turns send into "บันทึก" (`check`); that text is never saved, and the draft typed before
 * comes back once the edit is saved or cancelled. A reply keeps what is typed.
 * A new line in a list typed as "-" or "1." starts with the next mark (listLines).
 * The + button picks files into a tray over the field (Figma P1); what is typed goes with them as their caption.
 */
export function Composer({ roomId, disabledReason, waiting, replyTo, editing, onSend, onSendFiles, onEdit, onCancel, onTyping, addFiles }: Props) {
  const [draft, setDraft, clearDraft] = useDraft(roomId);
  // While editing, the field holds the message's text instead of the draft.
  const [editText, setEditText] = useState('');
  const text = editing ? editText : draft;
  const setText = editing ? setEditText : setDraft;
  const [error, setError] = useState<string | null>(null);
  const tray = useTray();
  const trayAdd = tray.add;
  useEffect(() => {
    if (!addFiles) return;
    addFiles.current = (picked) => void trayAdd(picked, false);
    return () => {
      addFiles.current = null;
    };
  }, [addFiles, trayAdd]);
  const area = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);

  const editingId = editing?.id;
  const editingText = editing?.text;
  useEffect(() => {
    if (editingId === undefined) return;
    setEditText(editingText ?? '');
    setError(null);
    area.current?.focus({ preventScroll: true });
  }, [editingId, editingText]);
  // A new reply takes the focus; new words in the same one do not.
  const replyId = replyTo?.id;
  useEffect(() => {
    if (replyId !== undefined) area.current?.focus({ preventScroll: true });
  }, [replyId]);

  // iPhone: a tap that focuses the field makes iOS scroll the whole page to reveal it, and useKeyboardInsets
  // then fights that scroll (the room "bounces"). So the first tap focuses the field itself, with
  // preventScroll; once it has the focus, touches (caret, selection, loupe) stay native. A native listener
  // with passive: false, so preventDefault is certain to hold (React's touch handlers are not guaranteed that).
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    // Where the finger came down (null: more than one finger). A drag or a pinch is not a tap: natively it never focuses.
    let start: { x: number; y: number } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      start = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null;
    };
    const onTouchEnd = (e: TouchEvent) => {
      const from = start;
      start = null;
      const t = e.changedTouches[0];
      if (!from || !t || Math.hypot(t.clientX - from.x, t.clientY - from.y) > TAP_SLOP) return;
      if (el.disabled || document.activeElement === el) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, []);

  // A new line in a list (native events: React's onBeforeInput is another one, without the input type). The
  // browser makes the new line, then the mark goes in after it: a browser scrolls the field to a line it
  // made, not to one a command inserted.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    let list: ListBreak | null = null;
    const onBeforeInput = (e: InputEvent) => {
      list = isNewLine(e) ? listBreak(el.value, el.selectionStart, el.selectionEnd) : null;
      if (!list || !('clear' in list)) return;
      e.preventDefault();
      typeOver(el, '', ...list.clear);
    };
    const onInput = (e: Event) => {
      const made = list;
      list = null;
      if (!made || 'clear' in made || !isNewLine(e as InputEvent)) return;
      typeOver(el, made.next, el.selectionStart, el.selectionStart + made.skip);
    };
    el.addEventListener('beforeinput', onBeforeInput);
    el.addEventListener('input', onInput);
    return () => {
      el.removeEventListener('beforeinput', onBeforeInput);
      el.removeEventListener('input', onInput);
    };
  }, []);

  // Grow with the text, up to five lines (fewer when five would take over 30% of a short screen or
  // a large text size, F16); then it scrolls inside. Empty, it is one line whatever the placeholder does.
  const fit = useRef(() => {});
  fit.current = () => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    const s = getComputedStyle(el);
    const box = {
      lineHeight: parseFloat(s.lineHeight) || 24,
      padding: parseFloat(s.paddingTop) + parseFloat(s.paddingBottom),
      border: parseFloat(s.borderTopWidth) + parseFloat(s.borderBottomWidth),
    };
    const size = fitTextarea({ ...box, scrollHeight: el.scrollHeight, empty: text === '' }, composerMaxLines({ ...box, viewport: window.innerHeight }));
    el.style.height = `${size.height}px`;
    el.style.overflowY = size.scrolls ? 'auto' : 'hidden';
  };
  useLayoutEffect(() => fit.current(), [text]);
  // The screen's height and the text size feed the fit too: a rotation, the window, or a new text size
  // (found on coming back to the app) fits it again without waiting for a keystroke.
  useEffect(() => subscribeScreenSize(() => fit.current()), []);

  const files = editing ? 0 : tray.items.length;
  const sendable = canSubmit({ text, offline: disabledReason === 'offline', waiting, files, busy: tray.preparing > 0 && !editing });
  const tooLong = text.length > MESSAGE_MAX;

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!sendable) return;
    setError(null);
    // An edit that changed nothing stays so, whatever the message ends in.
    const words = text === editing?.text ? text : dropEmptyItem(text);
    if (files > 0) {
      // A caption over the limit never gets here (the button is off and the counter is red), so no file is dropped by it.
      const { refused } = onSendFiles(
        tray.items.map((i) => i.file),
        words,
      );
      for (const t of refusalToasts(refused)) toast(t.title, { id: t.id, description: t.description });
      tray.clear();
      clearDraft();
      return;
    }
    const ok = editing ? onEdit(editing.id, words) : onSend(words);
    // A saved edit gives the field back its draft; a sent message empties it (and the draft goes).
    if (ok && !editing) clearDraft();
    else if (!ok) setError('ส่งไม่ได้ในตอนนี้ ลองอีกครั้ง');
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing && (replyTo || editing)) {
      e.preventDefault();
      cancel();
      return;
    }
    if (enterSends({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode }, finePointer())) {
      e.preventDefault();
      submit();
    }
  }

  function cancel() {
    setError(null);
    onCancel();
    // ✕ goes away under a keyboard or mouse user's focus: the field takes it. A tap on a phone
    // that left nothing focused doesn't bring the keyboard up.
    if (form.current?.contains(document.activeElement)) area.current?.focus({ preventScroll: true });
  }

  return (
    <form ref={form} onSubmit={submit} className="flex flex-col gap-[8px]">
      <ComposerBar replyTo={replyTo} editing={editing !== null} onCancel={cancel} />
      {!editing && (tray.items.length > 0 || tray.preparing > 0) && <AttachTray items={tray.items} preparing={tray.preparing} onRemove={tray.remove} />}
      {counterVisible(text.length) && (
        <p className={`self-end px-[8px] text-meta ${tooLong ? 'text-danger' : 'text-sub'}`}>
          {text.length}/{MESSAGE_MAX}
        </p>
      )}
      <div className="flex items-end gap-[8px]">
        {!editing && <AttachButton disabled={waiting} onPick={(picked, asFile) => void tray.add(picked, asFile)} />}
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
          aria-describedby={replyTo || editing ? COMPOSER_CONTEXT_ID : undefined}
          className={`block min-h-[48px] min-w-0 flex-1 resize-none rounded-[24px] border border-field-stroke bg-field-fill px-[18px] py-[11px] text-[length:max(16px,1rem)] leading-[1.412] text-ink placeholder:truncate placeholder:text-placeholder disabled:cursor-not-allowed disabled:bg-surface ${FOCUS_RING}`}
        />
        <Button
          type="submit"
          kind="primary"
          size="lg"
          iconOnly
          icon={editing ? Check : ArrowUp}
          label={editing ? 'บันทึก' : 'ส่ง'}
          disabled={!sendable}
          // Grows with the text size up to 56 px, so the field keeps its width (F16).
          capped
          // Keep the focus (and so the phone's keyboard) in the field when the button is pressed.
          onMouseDown={(e) => e.preventDefault()}
        />
      </div>
      {error && (
        <p role="alert" className="px-[8px] text-caption text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
