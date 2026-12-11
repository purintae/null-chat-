import { useCallback, useEffect, useState } from 'react';
import type { LocalMessage } from '../../store';

export interface ComposerTarget {
  /** The message being replied to. */
  replyId: string | null;
  /** The message being edited, with its text when the edit began. */
  editing: { id: string; text: string } | null;
  reply(id: string): void;
  edit(id: string, text: string): void;
  /** Ends the reply or the edit (sent, saved or cancelled). */
  clear(): void;
}

/**
 * What the composer is pointed at (spec 7.2, D9, D11): a reply or an edit, never both. Either ends
 * by itself when its message is unsent (here or on another device) or the room closes under it.
 */
export function useComposerTarget(messages: ReadonlyMap<string, LocalMessage> | undefined, roomOpen: boolean): ComposerTarget {
  const [replyId, setReplyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);

  const reply = useCallback((id: string) => {
    setEditing(null);
    setReplyId(id);
  }, []);
  const edit = useCallback((id: string, text: string) => {
    setReplyId(null);
    setEditing({ id, text });
  }, []);
  const clear = useCallback(() => {
    setReplyId(null);
    setEditing(null);
  }, []);

  const unsent = (id: string) => (messages?.get(id)?.deletedAt ?? null) !== null;
  const gone = (replyId !== null || editing !== null) && (!roomOpen || (replyId !== null && unsent(replyId)) || (editing !== null && unsent(editing.id)));
  useEffect(() => {
    if (gone) clear();
  }, [gone, clear]);

  return { replyId, editing, reply, edit, clear };
}
