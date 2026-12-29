import { ArrowUp, Check } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MutableRefObject } from 'react';
import { MESSAGE_MAX } from '@/shared/limits';
import type { PreparedFile } from '../files/resize';
import { finePointer } from '../lib/keyboard';
import { dropEmptyItem, listBreak, type ListBreak } from '../lib/listLines';
import { refusalToasts, type Refused } from '../lib/media';
import { canSubmit, composerMaxLines, counterVisible, enterSends, fitTextarea } from '../lib/room';
import { typeOver } from '../lib/typeOver';
import { useDraft } from '../local/drafts';
import { Button, FOCUS_RING } from '../ui/Button';
import { toast } from '../ui/toast';
import { subscribeScreenSize } from '../ui/useShortScreen';
import { AttachButton, AttachTray, useTray } from './AttachPicker';
import { COMPOSER_CONTEXT_ID, ComposerBar } from './room/ComposerBar';
import { SendOptions } from './room/SendOptions';

interface Props {
  /** The room whose draft the field holds (spec 7.3). */
  roomId: string;
  /** 'offline': the field still takes text but the send button is off until the device is back (spec 12). */
  disabledReason: 'offline' | null;
  /** The room's summary is not known yet (so neither is canSend): the field and send wait. */
  waiting: boolean;
  /** Set while replying: the original's id, and its name and short text (which can come later, or change). */
  replyTo: { id: string; name: string; text: string } | null;
  /** Set while editing one of my messages; with `sendAt`, one that still waits for its time. `saving`: the edit waits for its answer. */
  editing: { id: string; text: string; sendAt?: number; saving?: boolean } | null;
  onSend(text: string, opts?: { silent: true }): boolean;
  /** Sends the tray's files with the text; says which files the outbox refused. */
  onSendFiles(files: PreparedFile[], text: string, opts?: { silent: true }): { refused: Refused[] };
  /** "ตั้งเวลาส่ง…": `clear` empties this room's field once they are taken, if it still holds these words. */
  onSchedule(text: string, clear: () => void): void;
  /** The reader deleted what was typed (not a send that empties the field). */
  onEmptied(): void;
  /** Words whose schedule had no answer and turned out to have worked. */
  settled?: { text: string };
  /** `settled` was looked at: `emptied` says that the field held those words and is empty now. */
  onSettled(emptied: boolean): void;
  onEdit(id: string, text: string): boolean;
  /** Ends the reply or the edit (✕ on the bar, or Escape in the field). */
  onCancel(): void;
  onTyping(): void;
  /** One of the composer's menus is open. */
  onMenu?(open: boolean): void;
  /** Filled with the tray's add while the composer is mounted, so a file dropped on the room joins the tray shown here. */
  addFiles?: MutableRefObject<((files: File[]) => void) | null>;
}

/** A touch that moves farther than this (px) between down and up is a drag, not a tap. */
const TAP_SLOP = 10;

/**
 * How long (ms) nothing is sent after an edit is over, unless its writer left it or types. The same button is "ส่ง"
 * again then, with the draft back in the field, and the second press of a double one on "บันทึก" would send the
 * friend a half-written message. Half a second is the usual limit of a double click.
 */
const AFTER_EDIT_MS = 500;

/** The field holds these words, by what a send would make of it. */
const holds = (words: string) => (text: string) => dropEmptyItem(text).trim() === words.trim();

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
 * The send button also sends silently, or at a later time (SendOptions).
 */
export function Composer({ roomId, disabledReason, waiting, replyTo, editing, onSend, onSendFiles, onSchedule, onEmptied, settled, onSettled, onEdit, onCancel, onTyping, onMenu, addFiles }: Props) {
  const [draft, setDraft, clearDraft, clearDraftIf] = useDraft(roomId);
  const [picking, setPicking] = useState(false);
  const [asking, setAsking] = useState(false);
  const menuOpen = (picking && !editing) || asking;
  useEffect(() => {
    if (!menuOpen) return;
    onMenu?.(true);
    return () => onMenu?.(false);
  }, [menuOpen]);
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
  /** ✕ or Escape ended the edit: whoever pressed it knows what the button does now. */
  const left = useRef(false);
  /** An edit is over just now, by being saved or because its message is gone. */
  const [tooSoon, setTooSoon] = useState(false);
  useLayoutEffect(() => {
    if (editingId === undefined) return;
    left.current = false;
    setTooSoon(false);
    return () => setTooSoon(!left.current);
  }, [editingId]);
  useEffect(() => {
    if (!tooSoon) return;
    const timer = setTimeout(() => setTooSoon(false), AFTER_EDIT_MS);
    return () => clearTimeout(timer);
  }, [tooSoon]);
  // A new reply takes the focus; new words in the same one do not.
  const replyId = replyTo?.id;
  useEffect(() => {
    if (replyId !== undefined) area.current?.focus({ preventScroll: true });
  }, [replyId]);

  // Settled after all: the field is as if the answer had come, before the reader sees it. The draft, not an edit over it.
  useLayoutEffect(() => {
    if (!settled) return;
    const emptied = holds(settled.text)(draft);
    // First, so that the words and what is kept beside them leave the device in one write.
    onSettled(emptied);
    if (emptied) clearDraft();
  }, [settled]);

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

  // An edit that changed nothing stays so, whatever the message ends in.
  const words = text === editing?.text ? text : dropEmptyItem(text);

  function submit(e?: FormEvent, ...opts: [{ silent: true }] | []) {
    e?.preventDefault();
    if (!sendable || editing?.saving || tooSoon) return;
    setError(null);
    if (files > 0) {
      // A caption over the limit never gets here (the button is off and the counter is red), so no file is dropped by it.
      const { refused } = onSendFiles(
        tray.items.map((i) => i.file),
        words,
        ...opts,
      );
      for (const t of refusalToasts(refused)) toast(t.title, { id: t.id, description: t.description });
      tray.clear();
      clearDraft();
      return;
    }
    const ok = editing ? onEdit(editing.id, words) : onSend(words, ...opts);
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
      // A key that is held down goes on for longer than AFTER_EDIT_MS: it is one press.
      if (!e.repeat) submit();
    }
  }

  function cancel() {
    setError(null);
    left.current = true;
    onCancel();
    // ✕ goes away under a keyboard or mouse user's focus: the field takes it. A tap on a phone
    // that left nothing focused doesn't bring the keyboard up.
    if (form.current?.contains(document.activeElement)) area.current?.focus({ preventScroll: true });
  }

  return (
    <form ref={form} onSubmit={submit} className="flex flex-col gap-[8px]">
      <ComposerBar replyTo={replyTo} editing={editing} onCancel={cancel} />
      {!editing && (tray.items.length > 0 || tray.preparing > 0) && <AttachTray items={tray.items} preparing={tray.preparing} onRemove={tray.remove} />}
      {counterVisible(text.length) && (
        <p className={`self-end px-[8px] text-meta ${tooLong ? 'text-danger' : 'text-sub'}`}>
          {text.length}/{MESSAGE_MAX}
        </p>
      )}
      <div className="flex items-end gap-[8px]">
        {!editing && <AttachButton disabled={waiting} onPick={(picked, asFile) => void tray.add(picked, asFile)} onMenu={setPicking} />}
        <label htmlFor="composer" className="sr-only">
          ข้อความ
        </label>
        <textarea
          id="composer"
          ref={area}
          value={text}
          rows={1}
          disabled={waiting}
          // What would be typed during the save would go with the mode.
          readOnly={editing?.saving}
          placeholder="พิมพ์ข้อความ"
          onChange={(e) => {
            setText(e.target.value);
            setTooSoon(false);
            if (!editing && text.trim() && !e.target.value.trim()) onEmptied();
            if (e.target.value.trim() && !editing) onTyping();
          }}
          onKeyDown={onKeyDown}
          aria-describedby={replyTo || editing ? COMPOSER_CONTEXT_ID : undefined}
          className={`block min-h-[48px] min-w-0 flex-1 resize-none rounded-[24px] border border-field-stroke bg-field-fill px-[18px] py-[11px] text-[length:max(16px,1rem)] leading-[1.412] text-ink placeholder:truncate placeholder:text-placeholder disabled:cursor-not-allowed disabled:bg-surface ${FOCUS_RING}`}
        />
        <SendOptions
          enabled={sendable && !editing && !tooSoon}
          tooSoon={tooSoon || editing?.saving === true}
          hasFiles={files > 0}
          onSilent={() => submit(undefined, { silent: true })}
          onSchedule={() => onSchedule(words, () => clearDraftIf(holds(words)))}
          onMenu={setAsking}
        >
          <Button
            type="submit"
            kind="primary"
            size="lg"
            iconOnly
            icon={editing ? Check : ArrowUp}
            label={editing ? 'บันทึก' : 'ส่ง'}
            disabled={!sendable}
            // Not `disabled` while an edit is saved: it would lose the focus, and an answer can ask for another press.
            aria-disabled={editing?.saving || undefined}
            className="aria-disabled:opacity-60"
            // Grows with the text size up to 56 px, so the field keeps its width (F16).
            capped
            // Keep the focus (and so the phone's keyboard) in the field when the button is pressed.
            onMouseDown={(e) => e.preventDefault()}
          />
        </SendOptions>
      </div>
      {error && (
        <p role="alert" className="px-[8px] text-caption text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
