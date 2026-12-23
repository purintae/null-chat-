import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { projectReactions, recentEmoji, type Intent } from './lib/reactions';
import { findMessage } from './oldRange';
import { reconcileReactions, type RoomState } from './store';
import { toast } from './ui/toast';

type States = Record<string, RoomState>;
type Update = (room: string, fn: (s: RoomState) => RoomState) => RoomState;
/** What is on a message now, in an older stretch of the room too. */
const reactionsOn = (s: RoomState | undefined, id: string) => (s && findMessage(s, id))?.reactions;

/** Writes for the same message run in tap order. Never resend an uncertain write. */
export function useReactionWrites(states: States, me: string, online: boolean, update: Update) {
  const [pending, setPending] = useState<Intent[]>([]);
  const jobs = useRef(new Map<string, Intent[]>());
  const confirmed = useRef(states);
  confirmed.current = states;
  const connected = useRef(online);
  connected.current = online;
  useEffect(() => () => jobs.current.clear(), []);

  const react = useCallback((room: string, id: string, emoji: string, active: boolean) => {
    if (!connected.current) return;
    const key = room + '/' + id;
    const queue = jobs.current.get(key) ?? [];
    const intent: Intent = { room, id, emoji, active, actor: me, at: Date.now() };
    queue.push(intent);
    setPending(list => [...list, intent]);
    if (jobs.current.has(key)) return;
    jobs.current.set(key, queue);
    const current = () => jobs.current.get(key) === queue;
    let snapshot = reactionsOn(confirmed.current[room], id);
    const sync = (state: Awaited<ReturnType<typeof api.reactions>>) => {
      if (current()) snapshot = reactionsOn(update(room, s => reconcileReactions(s, id, state)), id);
    };
    void (async () => {
      while (queue.length && current()) {
        const job = queue[0]!;
        if (!connected.current) break;
        const latest = reactionsOn(confirmed.current[room], id);
        if (latest && latest.version > (snapshot?.version ?? 0)) snapshot = latest;
        const existing = snapshot?.items.some(r => r.userId === me);
        const failure = !job.active ? 'ถอนรีแอคชันไม่สำเร็จ' : existing ? 'เปลี่ยนรีแอคชันไม่สำเร็จ' : 'เพิ่มรีแอคชันไม่สำเร็จ';
        try {
          sync(await api.reactions(room, id, {emoji: job.emoji, active: job.active}));
          if (current() && job.active) recentEmoji(me, job.emoji);
        } catch (error) {
          if (!current()) return;
          const rejected = error instanceof ApiError && error.status < 500 && error.status !== 408;
          if (rejected) {
            toast(failure);
          } else {
            try {
              const actual = await api.reactions(room, id);
              sync(actual);
              if (actual.items.some(r => r.userId === me && r.emoji === job.emoji) !== job.active) {
                toast(failure);
              }
            } catch {
              // On reconnect the ordinary cursor catch-up resolves the unknown outcome.
              if (current()) toast('ตรวจสอบรีแอคชันไม่ได้ รอเชื่อมต่ออีกครั้ง');
              break;
            }
          }
        }
        queue.shift();
        if (current()) setPending(list => list.filter(i => i !== job));
      }
      if (!current()) return;
      jobs.current.delete(key);
      if (queue.length) setPending(list => list.filter(i => !queue.includes(i)));
    })();
  }, [me, update]);
  const display = useMemo(() => projectReactions(states, pending), [states, pending]);
  return { react, display };
}
