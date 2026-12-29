import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ScheduledMessage } from '@/shared/protocol';
import { api } from '../../api';
import { useRoomActions, useRoomsData, type ScheduleOutcome } from '../../rooms';
import type { RoomState } from '../../store';
import { whenDialogGone } from '../../ui/confirm';
import { toast } from '../../ui/toast';
import { ScheduledBar } from './ScheduledBar';
import type { ComposerTarget, Editing } from './useComposerTarget';
import { IS_GONE, SCHEDULE_TOAST, WAS_SENT, type TimeRequest } from './useScheduleSheet';

const ScheduledSheet = lazy(() => import('./ScheduledSheet'));

/** What is said when a command did not work, and the message still waits. Nothing is said when it did. */
const FAILED = {
  send: 'ส่งไม่ได้ในตอนนี้ ลองอีกครั้ง',
  edit: 'ทำไม่สำเร็จ ลองอีกครั้ง',
  cancel: 'ยังยกเลิกไม่ได้ ลองอีกครั้ง',
};
/** "ส่งเลย" that will still go out: who sends the words again would send them twice. */
const TRYING = 'ยังส่งไม่ได้ ระบบกำลังลองให้ต่อ';

/** A command on a message: on its way, or answered and not dealt with yet. */
interface Working {
  kind: keyof typeof FAILED;
  /** The words an edit saves. */
  words?: string;
  outcome?: ScheduleOutcome;
}

const say = (words: string) => toast(words, { id: SCHEDULE_TOAST });
const nothing = () => {};

/**
 * My messages in the room that wait for their time (send options spec 4 and 5): the bar over the composer, their
 * list, what each command on one does, and editing one in the composer. A room that was left hears of no answer.
 */
export function useScheduledBar(o: {
  roomId: string;
  state: RoomState | undefined;
  roomOpen: boolean;
  online: boolean;
  /** What the composer is pointed at: a message that waits is edited there. */
  target: ComposerTarget;
  /** Opens the sheet that picks a time. */
  pick(request: TimeRequest): void;
  /** The list comes up: nothing that is still on its way may come over it. */
  onOpen(): void;
  /** "ส่งเลย" worked. The room may not have the message yet. */
  onSent(): void;
  /** What had the focus is gone. */
  focusTitle(): void;
}): {
  bar: ReactNode;
  sheet: ReactNode;
  /** The list is over the room. */
  covering: boolean;
  /** Opens the list, if anything waits. */
  openList(): void;
  /** What the composer edits; one that waits with its time as it is now, and whether it is being saved. */
  editing: (Editing & { saving?: boolean }) | null;
  /** Saves the message that waits. The mode ends with the answer; false when none is edited. */
  saveEdit(text: string): boolean;
  /** The message waited here before it went out. */
  waited(id: string): boolean;
} {
  const { roomId, state, target, focusTitle } = o;
  const { cancelScheduled, reschedule, sendScheduled } = useRoomActions();
  const items = useRoomsData().scheduled(roomId);
  const seen = useRef(new Set<string>());
  useLayoutEffect(() => {
    for (const m of items) seen.current.add(m.id);
  }, [items]);

  const [list, setList] = useState<'open' | 'closing' | null>(null);
  // The last one is gone from under the reader: the room is not covered any more.
  if (list === 'open' && items.length === 0) setList('closing');
  const listed = list !== null;
  const waits = useRef(false);
  useLayoutEffect(() => {
    waits.current = items.length > 0;
  });
  useEffect(() => {
    if (!listed) return;
    // The bar that opened it goes with the last message, and the focus would land on whatever comes after it. The
    // question over the list, if one was up, leaves first.
    return () =>
      void whenDialogGone().then(() => {
        const at = document.activeElement;
        if (at === document.body || (!waits.current && at?.id !== 'composer')) focusTitle();
      });
  }, [listed]);
  function openList() {
    if (items.length === 0) return;
    o.onOpen();
    setList('open');
  }

  // ---- commands ----

  const [working, setWorking] = useState<Readonly<Record<string, Working>>>({});
  /**
   * The messages that take no other command: from a press until its answer is on screen. Not state: what is on
   * screen can be a render behind, and a press on it must not send the command again.
   */
  const taken = useRef(new Set<string>());
  async function run(id: string, kind: Working['kind'], command: () => Promise<ScheduleOutcome>, words?: string) {
    if (taken.current.has(id)) return;
    taken.current.add(id);
    setWorking((all) => ({ ...all, [id]: { kind, words } }));
    const outcome = await command();
    // Unless it is over by now: the message went out before the answer came.
    setWorking((all) => (all[id] ? { ...all, [id]: { ...all[id], outcome } } : all));
  }
  function over(id: string) {
    taken.current.delete(id);
    setWorking(({ [id]: _, ...rest }) => rest);
  }

  // ---- the message that is edited while it waits ----

  const edited = target.editing?.sendAt === undefined ? null : target.editing;
  const row = edited ? items.find((m) => m.id === edited.id) : undefined;
  const arrived = edited ? state?.messages.get(edited.id) : undefined;
  const job = edited ? working[edited.id] : undefined;
  /** The words being saved are the ones that went out: the save was in time, whatever is heard of it. */
  const inTime = job?.kind === 'edit' && job.words === arrived?.text;

  /** The old words went out: what was typed goes on as an edit of the sent message. */
  function wentOut() {
    target.becameSent();
    say(WAS_SENT);
  }
  function wasCancelled() {
    target.clear();
    say(IS_GONE);
  }

  useLayoutEffect(() => {
    for (const [id, { kind, outcome }] of Object.entries(working)) {
      if (!outcome) continue;
      over(id);
      const mine = edited?.id === id;
      if (outcome === 'done' || (mine && inTime)) {
        toast.dismiss(SCHEDULE_TOAST);
        if (kind === 'send') o.onSent();
        // Saved, or cancelled from the list while it was edited.
        else if (mine) target.clear();
      } else if (outcome === 'sent') {
        if (mine) wentOut();
        else say(WAS_SENT);
      } else if (outcome === 'gone') {
        if (mine) wasCancelled();
        else say(IS_GONE);
      } else say(outcome === 'trying' ? TRYING : FAILED[kind]);
    }
  }, [working]);

  const overtaken = arrived !== undefined && !inTime;
  useLayoutEffect(() => {
    if (!edited || !overtaken) return;
    // An answer that is still to come has nothing to add.
    if (job?.kind === 'send') o.onSent();
    over(edited.id);
    wentOut();
  }, [overtaken]);

  // Not in the list any more: it went out, which the room can be a moment behind with, or it was cancelled on
  // another device. The room is asked.
  const missing = edited && !row && !arrived && !job ? edited.id : null;
  useEffect(() => {
    if (missing === null) return;
    let asked = true;
    api.sentTexts(roomId, [missing]).then(
      (found) => {
        if (asked) (found.some((m) => m.id === missing) ? wentOut : wasCancelled)();
      },
      // Nobody can say now: saving it will.
      nothing,
    );
    return () => {
      asked = false;
    };
  }, [missing]);

  return {
    waited: (id) => seen.current.has(id),
    covering: list === 'open',
    openList,
    editing: edited ? { ...edited, sendAt: row?.sendAt ?? edited.sendAt, saving: job !== undefined } : target.editing,
    saveEdit: (text) => {
      if (!edited) return false;
      const { id } = edited;
      const words = text.trim();
      if (words === (row ?? edited).text.trim()) target.clear();
      else void run(id, 'edit', () => reschedule(roomId, id, { text: words }), words);
      return true;
    },
    bar: items.length > 0 && <ScheduledBar items={items} onOpen={openList} onGoneFocused={focusTitle} />,
    sheet: listed && (
      <Suspense fallback={null}>
        <ScheduledSheet
          open={list === 'open'}
          items={items}
          busy={(id) => working[id] !== undefined}
          online={o.online}
          roomOpen={o.roomOpen}
          onSend={(m) => void run(m.id, 'send', () => sendScheduled(roomId, m.id))}
          onEdit={(m) => {
            setList('closing');
            target.editScheduled(m);
          }}
          onChangeTime={(m) => o.pick({ initial: m.sendAt, choose: (at) => reschedule(roomId, m.id, { sendAt: at }), done: nothing })}
          onCancel={(m) => void run(m.id, 'cancel', () => cancelScheduled(roomId, m.id))}
          onClose={() => setList('closing')}
          onClosed={() => setList(null)}
        />
      </Suspense>
    ),
  };
}
