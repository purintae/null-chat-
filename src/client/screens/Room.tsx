import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { NUDGE_TEXT, peerDisplayName } from '../copy';
import { Composer } from '../components/Composer';
import { MessageItem } from '../components/MessageItem';
import { messageStatus, peerCursors } from '../lib/messageStatus';
import { buildTimeline, firstUnreadSeq } from '../lib/timeline';
import { useRooms } from '../rooms';
import { useSession } from '../session';

const NUDGE_KEY = 'nc.passwordNudgeDismissed';

function nudgeDismissed(): boolean {
  try {
    return localStorage.getItem(NUDGE_KEY) === '1';
  } catch {
    return false;
  }
}

function short(text: string | null, n = 60): string {
  const t = (text ?? '').replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

export function Room({ roomId, onBack }: { roomId: string; onBack(): void }) {
  const { me } = useSession();
  const { rooms, states, meta, openRoom, loadOlder, ensureMessage, send, retry, edit, unsend, typing, typingUsers, setViewing, markRead, isOnline, changeFailures } =
    useRooms();

  const state = states[roomId];
  const roomMeta = meta[roomId];
  const summary = rooms?.find((r) => r.id === roomId);
  const peer = summary?.peer ?? null;
  const ready = roomMeta?.status === 'ready' && state !== undefined;
  const peerName = peer ? peerDisplayName(peer) : '';
  // Edit/unsend stay disallowed once the room is closed (block/unfriend), so their actions hide.
  const canChange = summary?.canSend === true;

  const [anchor, setAnchor] = useState<number | null | undefined>(undefined);
  const [replyId, setReplyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nudgeHidden, setNudgeHidden] = useState(nudgeDismissed);

  const scroller = useRef<HTMLDivElement>(null);
  const didInitialScroll = useRef(false);
  const nearBottom = useRef(true);
  const prevLast = useRef<string | undefined>(undefined);
  const prependSnap = useRef<{ h: number; top: number } | null>(null);
  const loadingOlder = useRef(false);

  useEffect(() => {
    void openRoom(roomId);
    setViewing(roomId);
    return () => setViewing(null);
  }, [roomId, openRoom, setViewing]);

  const messages = useMemo(
    () => (state ? state.order.map((id) => state.messages.get(id)).filter((m): m is NonNullable<typeof m> => !!m) : []),
    [state],
  );
  const topSeq = useMemo(() => messages.reduce((n, m) => (m.status === 'sent' && m.seq > n ? m.seq : n), 0), [messages]);

  // Snapshot the unread position once, when the room first shows messages.
  useEffect(() => {
    if (!ready || anchor !== undefined || !state) return;
    setAnchor(firstUnreadSeq(messages, me.id, state.members[me.id]?.lastReadSeq ?? 0));
  }, [ready, anchor, state, messages, me.id]);

  // Mark read while the room is open and the page is visible.
  useEffect(() => {
    if (!ready || topSeq <= 0) return;
    markRead(roomId, topSeq);
    const onVis = () => markRead(roomId, topSeq);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [ready, roomId, topSeq, markRead]);

  // First scroll: to the "new messages" line, else to the bottom.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !ready || anchor === undefined || didInitialScroll.current) return;
    didInitialScroll.current = true;
    const divider = el.querySelector('#unread-divider');
    if (divider) divider.scrollIntoView({ block: 'start' });
    else el.scrollTop = el.scrollHeight;
    nearBottom.current = !divider;
    prevLast.current = messages[messages.length - 1]?.id;
  }, [ready, anchor, messages]);

  const firstId = messages[0]?.id;
  const last = messages[messages.length - 1];
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !didInitialScroll.current) return;
    if (prependSnap.current) {
      el.scrollTop = prependSnap.current.top + (el.scrollHeight - prependSnap.current.h);
      prependSnap.current = null;
      return;
    }
    if (last && last.id !== prevLast.current) {
      prevLast.current = last.id;
      if (nearBottom.current || last.senderId === me.id) el.scrollTop = el.scrollHeight;
    }
  }, [firstId, last, messages.length, me.id]);

  const fetchOlder = useCallback(() => {
    const el = scroller.current;
    if (!el || loadingOlder.current || !roomMeta?.hasMore) return;
    loadingOlder.current = true;
    prependSnap.current = { h: el.scrollHeight, top: el.scrollTop };
    loadOlder(roomId)
      .catch(() => {
        prependSnap.current = null;
        setNotice('โหลดข้อความเก่าไม่สำเร็จ');
      })
      .finally(() => {
        loadingOlder.current = false;
      });
  }, [loadOlder, roomId, roomMeta?.hasMore]);

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (el.scrollTop < 60) fetchOlder();
  }

  async function jumpTo(id: string) {
    const found = await ensureMessage(roomId, id);
    if (!found) {
      setNotice('ไม่พบข้อความต้นทาง');
      return;
    }
    prependSnap.current = null;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        document.getElementById(`msg-${id}`)?.scrollIntoView({ block: 'center' });
        setHighlight(id);
        setTimeout(() => setHighlight((h) => (h === id ? null : h)), 1500);
      }),
    );
  }

  // An edit or unsend that got a nack, or no ack in time.
  const failures = changeFailures[roomId] ?? 0;
  const seenFailures = useRef(failures);
  useEffect(() => {
    if (failures > seenFailures.current) setNotice('ทำไม่สำเร็จ ลองอีกครั้ง');
    seenFailures.current = failures;
  }, [failures]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(t);
  }, [notice]);

  const timeline = useMemo(
    () => buildTimeline(messages, { now: Date.now(), firstUnreadSeq: anchor ?? null }),
    [messages, anchor],
  );
  const cursors = state ? peerCursors(state.members, me.id) : { lastReadSeq: 0, lastDeliveredSeq: 0 };
  const hasReceived = messages.some((m) => m.senderId !== me.id);
  const showNudge = !me.hasPassword && hasReceived && !nudgeHidden;
  const typingNow = typingUsers(roomId).length > 0;
  const replyTarget = replyId ? state?.messages.get(replyId) : undefined;

  function dismissNudge() {
    try {
      localStorage.setItem(NUDGE_KEY, '1');
    } catch {
      /* private mode: dismiss for this visit only */
    }
    setNudgeHidden(true);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-neutral-200 pb-2">
        <button type="button" onClick={onBack} aria-label="กลับ" className="rounded-md p-2">
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <div className="min-w-0">
          <p className="flex items-center gap-2 truncate font-medium">
            {peerName}
            {peer && (
              <span
                role="img"
                aria-label={isOnline(peer) ? 'ออนไลน์' : 'ออฟไลน์'}
                className={`inline-block size-2 rounded-full ${isOnline(peer) ? 'bg-green-500' : 'bg-neutral-300'}`}
              />
            )}
          </p>
          <p className="h-4 text-xs text-neutral-500" aria-live="polite">
            {typingNow ? 'กำลังพิมพ์…' : ''}
          </p>
        </div>
      </div>

      {showNudge && (
        <div role="note" className="mt-2 flex items-start justify-between gap-2 rounded-md bg-amber-50 p-3 text-sm">
          <p>{NUDGE_TEXT}</p>
          <button type="button" onClick={dismissNudge} aria-label="ปิด" className="shrink-0 rounded p-1">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain py-3" aria-label="ข้อความ" data-chat-scroller>
        {roomMeta?.status === 'error' && (
          <div className="p-4 text-center">
            <p>โหลดข้อความไม่สำเร็จ</p>
            <button type="button" className="mt-2 underline" onClick={() => void openRoom(roomId)}>
              ลองใหม่
            </button>
          </div>
        )}
        {!ready && roomMeta?.status !== 'error' && <p className="p-4 text-center text-neutral-500">กำลังโหลด…</p>}
        {ready && roomMeta?.hasMore && (
          <button type="button" onClick={fetchOlder} className="mx-auto mb-3 block text-sm underline">
            โหลดข้อความเก่า
          </button>
        )}
        {ready && messages.length === 0 && <p className="p-4 text-center text-neutral-500">ยังไม่มีข้อความ ลองทักทายดู</p>}
        <ul className="flex flex-col gap-2">
          {ready &&
            timeline.map((item) => {
              if (item.kind === 'date') {
                return (
                  <li key={item.key} className="py-2 text-center text-xs text-neutral-500">
                    {item.label}
                  </li>
                );
              }
              if (item.kind === 'unread') {
                return (
                  <li key={item.key} id="unread-divider" className="flex items-center gap-2 py-2 text-xs text-amber-700">
                    <span className="h-px flex-1 bg-amber-300" />
                    ข้อความใหม่
                    <span className="h-px flex-1 bg-amber-300" />
                  </li>
                );
              }
              const m = state!.messages.get(item.id)!;
              const mine = m.senderId === me.id;
              const orig = m.replyToId ? state!.messages.get(m.replyToId) : undefined;
              const reply = m.replyToId
                ? {
                    senderName: orig ? (orig.senderId === me.id ? 'คุณ' : peerName) : '',
                    text: orig ? short(orig.text) : null,
                    deleted: orig ? orig.deletedAt !== null : false,
                  }
                : null;
              return (
                <li key={item.key}>
                  <MessageItem
                    message={m}
                    mine={mine}
                    canChange={canChange}
                    status={mine ? messageStatus(m, cursors) : null}
                    reply={reply}
                    highlighted={highlight === m.id}
                    onReply={() => {
                      setEditing(null);
                      setReplyId(m.id);
                    }}
                    onEdit={() => {
                      setReplyId(null);
                      setEditing({ id: m.id, text: m.text ?? '' });
                    }}
                    onUnsend={() => {
                      if (!unsend(roomId, m.id)) setNotice('ไม่ได้เชื่อมต่อ ลองอีกครั้งเมื่อกลับมาออนไลน์');
                    }}
                    onRetry={() => retry(roomId, m.id)}
                    onJumpToReply={() => m.replyToId && void jumpTo(m.replyToId)}
                  />
                </li>
              );
            })}
        </ul>
      </div>

      {notice && (
        <p role="status" className="py-1 text-center text-xs text-neutral-600">
          {notice}
        </p>
      )}
      <Composer
        canSend={summary?.canSend ?? true}
        replyTo={replyTarget ? { name: replyTarget.senderId === me.id ? 'คุณ' : peerName, text: short(replyTarget.text, 40) } : null}
        editing={editing}
        onSend={(text) => {
          const ok = send(roomId, text, replyId ?? undefined);
          if (ok) setReplyId(null);
          return ok;
        }}
        onEdit={(id, text) => {
          const ok = edit(roomId, id, text);
          if (ok) setEditing(null);
          return ok;
        }}
        onCancel={() => {
          setReplyId(null);
          setEditing(null);
        }}
        onTyping={() => typing(roomId)}
      />
    </div>
  );
}
