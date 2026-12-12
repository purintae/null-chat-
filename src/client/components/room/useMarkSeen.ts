import { useCallback, useEffect, type RefObject } from 'react';
import { lastSeenIndex } from '../../lib/room';

/**
 * "อ่านแล้ว" as the reader sees messages (spec 7.2), not as soon as the room opens: marks read up to
 * the newest message whose bottom has come up above the composer. It looks once the room has made
 * its first scroll, whenever messages change, when the page comes back on screen, and on every
 * scroll through the function it returns. `sent` is the room's sent messages in list order (each
 * rendered as `#msg-<id>`); `readSeq` is my read cursor as the room knows it, so a room already read
 * to the end measures nothing. `markRead` batches and still drops anything while the page is hidden.
 */
export function useMarkSeen(o: {
  roomId: string;
  sent: readonly { id: string; seq: number }[];
  readSeq: number;
  started: boolean;
  bar: RefObject<HTMLElement | null>;
  markRead: (roomId: string, seq: number) => void;
}): () => void {
  const { roomId, sent, readSeq, started, bar, markRead } = o;
  const topSeq = sent[sent.length - 1]?.seq ?? 0;

  const markSeen = useCallback(() => {
    const composer = bar.current;
    if (!started || !composer || topSeq <= readSeq) return;
    const bottomOf = (i: number) => document.getElementById(`msg-${sent[i]!.id}`)?.getBoundingClientRect().bottom ?? null;
    const i = lastSeenIndex(sent.length, bottomOf, composer.getBoundingClientRect().top);
    const seq = i < 0 ? 0 : sent[i]!.seq;
    if (seq > readSeq) markRead(roomId, seq);
  }, [started, topSeq, readSeq, sent, bar, roomId, markRead]);

  useEffect(() => {
    markSeen();
    document.addEventListener('visibilitychange', markSeen);
    return () => document.removeEventListener('visibilitychange', markSeen);
  }, [markSeen]);

  return markSeen;
}
