import { useEffect, useMemo, useRef, useState } from 'react';
import { missingQuotes, type ShownList } from '../../oldRange';
import { useRoomActions } from '../../rooms';
import type { RoomState } from '../../store';

/**
 * Asks for the messages that the quotes on screen, and the reply being written (`replyId`), are of and this
 * device does not have: those of a page together. Until one is here its quote says only that there is a
 * message, and a failure says nothing more.
 *
 * After a failure they are asked for again when the room can next be reached (`online`), or when what is missing
 * changes: never over and over. `holdPlace` runs just before an answer goes in, as the quotes grow with it.
 */
export function useQuotes(o: {
  roomId: string;
  state: RoomState | undefined;
  shown: ShownList | null;
  replyId: string | null;
  online: boolean;
  holdPlace(): void;
}): void {
  const { roomId, state, shown, replyId, online, holdPlace } = o;
  const { loadQuotes } = useRoomActions();
  // As one string: it stays the same through every change of the room that is not about quotes.
  const missing = useMemo(() => (state && shown ? missingQuotes(state, shown, replyId).sort().join(' ') : ''), [state, shown, replyId]);

  /** Which connection this is. A request may fail only after the next one opened, which has then asked for nothing. */
  const connection = useRef(0);
  const [late, setLate] = useState(0);
  useEffect(() => {
    if (online) connection.current += 1;
  }, [online]);
  useEffect(() => {
    if (!online || missing === '') return;
    const asked = connection.current;
    void loadQuotes(roomId, missing.split(' '), holdPlace).then(() => {
      if (connection.current !== asked) setLate((n) => n + 1);
    });
  }, [roomId, missing, online, late, loadQuotes, holdPlace]);
}
