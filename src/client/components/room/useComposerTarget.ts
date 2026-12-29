import { useCallback, useEffect, useState } from 'react';
import type { ScheduledMessage } from '@/shared/protocol';

/** A message being edited, with its text when the edit began. */
export interface Editing {
  id: string;
  text: string;
  /** When it goes out, for one that still waits. */
  sendAt?: number;
}

export interface ComposerTarget {
  /** The message being replied to. */
  replyId: string | null;
  editing: Editing | null;
  reply(id: string): void;
  edit(id: string, text: string): void;
  editScheduled(m: ScheduledMessage): void;
  /** The message that waited is in the room: the edit goes on as one of a sent message, with what was typed. */
  becameSent(): void;
  /** Ends the reply or the edit (sent, saved or cancelled). */
  clear(): void;
}

/**
 * What the composer is pointed at (spec 7.2, D9, D11): a reply or an edit, never both. Either ends
 * by itself when its message is unsent (here or on another device; `unsent`, for one that is not loaded
 * too) or the room closes under it.
 */
export function useComposerTarget(unsent: (id: string) => boolean, roomOpen: boolean): ComposerTarget {
  const [replyId, setReplyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);

  const reply = useCallback((id: string) => {
    setEditing(null);
    setReplyId(id);
  }, []);
  const edit = useCallback((id: string, text: string) => {
    setReplyId(null);
    setEditing({ id, text });
  }, []);
  const editScheduled = useCallback(({ id, text, sendAt }: ScheduledMessage) => {
    setReplyId(null);
    setEditing({ id, text, sendAt });
  }, []);
  const becameSent = useCallback(() => setEditing((e) => e && { id: e.id, text: e.text }), []);
  const clear = useCallback(() => {
    setReplyId(null);
    setEditing(null);
  }, []);

  const gone = (replyId !== null || editing !== null) && (!roomOpen || (replyId !== null && unsent(replyId)) || (editing !== null && unsent(editing.id)));
  useEffect(() => {
    if (gone) clear();
  }, [gone, clear]);

  return { replyId, editing, reply, edit, editScheduled, becameSent, clear };
}
