import { GlassScope } from '../ui/GlassScope';
import { ArrowLeft, Check, ChevronRight, FileText, Forward, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Message, RoomSummary } from '@/shared/protocol';
import type { Peer } from '@/shared/types';
import { firstUrl } from '@/shared/links';
import { FORWARDED, FORWARD_TIMEOUT_MS, selectedContent } from '@/shared/forward';
import { MESSAGE_MAX } from '@/shared/limits';
import { api } from '../api';
import { peerDisplayName } from '../copy';
import { ForwardQueue, type Progress, type Delivery } from '../lib/forwardQueue';
import { personMatcher } from '../lib/peopleSearch';
import { fileUrl, viewAttachments } from '../lib/media';
import { attachmentPhrase } from '../lib/roomPreview';
import { isViewable } from '../lib/viewer';
import { findMessage } from '../oldRange';
import { useRoomsData, useRoomsList } from '../rooms';
import { useNav } from '../nav/NavProvider';
import { useLayout } from '../ui/layout';
import { Avatar } from '../ui/Avatar';
import { Button, FOCUS_RING } from '../ui/Button';
import { SearchField } from '../ui/SearchField';
import { toast } from '../ui/toast';
import { useKeyboardInsets } from './room/layout';
import { AttachmentBody } from './AttachmentBubble';
import { Viewer } from './Viewer';

type Contact = { id: string; peer: Peer; name: string; time: number };
type Panel = 'pick' | 'people' | 'preview' | 'confirm' | 'discard';
const labels: Record<Delivery, string> = {
  queued: 'รอส่ง',
  sending: 'กำลังส่ง',
  sent: 'สำเร็จ',
  failed: 'ไม่สำเร็จ',
  unknown: 'รอยืนยัน',
};
const line = 'flex w-full min-h-14 items-center gap-3 py-2 px-2 text-left rounded-2xl';
const tap = 'cursor-pointer hover:bg-surface rounded-xl ' + FOCUS_RING;
function progressLabel(p: Progress, seconds: number) {
  switch (p.phase) {
    case 'waiting':
      return `ส่งต่ออัตโนมัติใน ${seconds} วินาที`;
    case 'running':
      return `กำลังส่ง ${p.done}/${p.total}`;
    case 'offline':
      return 'การส่งหยุดลงขณะออฟไลน์';
    case 'stopped':
      return 'หยุดส่งแล้ว';
    case 'missing':
      return 'ไม่สามารถส่งต่อได้ เนื่องจากไฟล์ถูกลบแล้ว';
    case 'expired':
      return 'รายการนี้หมดอายุแล้ว';
    default:
      return 'ส่งต่อยังไม่ครบ';
  }
}
function contacts(rooms: RoomSummary[], source: string): Contact[] {
  const unique = new Map<string, Contact>();
  for (const room of rooms) {
    if (room.kind !== 'direct' || !room.peer || !room.canSend || room.id === source) continue;
    unique.set(room.peer.userId, {
      id: room.id,
      peer: room.peer,
      name: peerDisplayName(room.peer),
      time: room.lastMessage?.createdAt ?? 0,
    });
  }
  return [...unique.values()];
}
function Photo({ c }: { c: Contact }) {
  return <Avatar name={c.name} size={40} avatarId={c.peer.avatarId} />;
}
function Identity({ c }: { c: Contact }) {
  return (
    <>
      <Photo c={c} />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{c.name}</span>
        <span className="block truncate text-caption text-sub">@{c.peer.username}</span>
      </span>
    </>
  );
}
function release(token: string) {
  void api.closeForward(token).catch(() => {}); // Abandoned sessions are also swept by cron.
}

interface Props {
  message: Message;
  attachmentId?: string;
  onClose(): void;
}
export default function ForwardDialog({ message, attachmentId, onClose }: Props) {
  const { rooms } = useRoomsList();
  const { states } = useRoomsData();
  const nav = useNav();
  const narrow = useLayout() === 'narrow';
  const dialog = useRef<HTMLDialogElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const queue = useRef<ForwardQueue | null>(null);
  const token = useRef('');
  const closed = useRef(false);
  const preparing = useRef(false);
  const [panel, setPanel] = useState<Panel>('pick');
  const [media, setMedia] = useState('');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Contact[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [online, setOnline] = useState(navigator.onLine !== false);
  const [now, setNow] = useState(Date.now);
  const [revision, setRevision] = useState(message);
  const source = states[message.roomId];
  const original = source && findMessage(source, message.id);
  const latest = original && (original.editedAt ?? 0) >= (revision.editedAt ?? 0) ? original : revision;
  const [frozen, setFrozen] = useState<Message | null>(null);
  const current = frozen ?? latest;
  const edited = current.editedAt !== message.editedAt || current.text !== message.text;
  const content = selectedContent(current, attachmentId);
  const files = content.attachments;
  const singlePhotoFromSet = attachmentId && current.attachments.length > 1 && files[0]?.mime.startsWith('image/');
  const phrase = singlePhotoFromSet ? 'ส่งเฉพาะรูปนี้' : attachmentPhrase(files);
  const available = useMemo(() => contacts(rooms ?? [], message.roomId), [rooms, message.roomId]);
  const recent = useMemo(
    () =>
      available
        .filter((c) => c.time)
        .sort((a, b) => b.time - a.time)
        .slice(0, 10),
    [available],
  );
  const filtered = useMemo(() => {
    const matches = personMatcher(query);
    return available
      .filter((c) => !matches || matches(c.name, c.peer.username))
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  }, [query, available]);
  const phase = progress?.phase;
  const locked = busy || phase === 'running' || phase === 'waiting';
  const removable = !busy && (!progress || phase === 'stopped' || phase === 'offline');
  const terminal = phase === 'missing' || phase === 'expired';
  const seconds = Math.max(0, Math.ceil(((progress?.until ?? 0) - now) / 1000));
  const picked = chosen.filter((c) => progress?.rows.get(c.id) !== 'sent' && (!progress || progress.rows.has(c.id)));
  const selected = new Set(picked.map((c) => c.id));
  const counts = { sent: 0, failed: 0, unknown: 0, queued: 0, sending: 0 };
  progress?.rows.forEach((value) => counts[value]++);
  const toggle = (c: Contact) => {
    if (!removable) return;
    if (progress) {
      queue.current?.remove(c.id);
      return;
    }
    const adding = !selected.has(c.id);
    setChosen((old) => (adding ? [...old, c] : old.filter((x) => x.id !== c.id)));
    if (adding) {
      setQuery('');
      if (query) dialog.current?.querySelector('input')?.focus();
      requestAnimationFrame(() => {
        const el = chips.current;
        if (el) el.scrollLeft = el.scrollWidth;
      });
    } else if (chosen.length === 1) setPanel('pick');
  };
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    queue.current?.dispose();
    dialog.current?.close();
    onClose();
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(message.id)}"]`)?.focus({ preventScroll: true }),
    );
  };
  const closeLayer = () => {
    if (media) {
      setMedia('');
      return;
    }
    if (panel !== 'pick') {
      setPanel('pick');
      return;
    }
    if (locked) return;
    if (!terminal && (progress ? picked.length > 0 : !!note.trim())) setPanel('discard');
    else close();
  };
  const submit = async (confirmed = false) => {
    if (locked || preparing.current || closed.current) return;
    if (terminal || (!picked.length && progress)) {
      close();
      return;
    }
    if (!online || !picked.length || seconds) return;
    if (progress) {
      queue.current?.resume();
      return;
    }
    if (edited && !confirmed) {
      setPanel('confirm');
      return;
    }
    preparing.current = true;
    setBusy(true);
    setError('');
    setPanel('pick');
    try {
      const result = await api.startForward(
        message.roomId,
        { messageId: message.id, attachmentId, text: current.text, editedAt: current.editedAt, note },
        AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      );
      if (closed.current) {
        if (result.status === 'ready') release(result.token);
        return;
      }
      if (result.status === 'changed') {
        setRevision(result.message);
        setPanel('confirm');
        return;
      }
      if (result.status !== 'ready') {
        close();
        toast(result.status === 'deleted' ? 'ข้อความนี้ถูกยกเลิกการส่งแล้ว' : 'ไม่สามารถส่งต่อได้ เนื่องจากไฟล์ถูกลบแล้ว');
        return;
      }
      token.current = result.token;
      setFrozen(current);
      const q = new ForwardQueue(
        picked.map((c) => c.id),
        (id) => api.forward(result.token, id),
        (p) => {
          if (closed.current) return;
          setProgress(p);
          setNow(Date.now());
          if (p.phase === 'complete') {
            const n = p.rows.size,
              destination = p.rows.keys().next().value!;
            close();
            toast(
              n === 1 ? 'ส่งต่อแล้ว' : p.retried && !p.reduced ? 'ส่งต่อครบทั้ง ' + n + ' คนแล้ว' : 'ส่งต่อแล้ว ' + n + ' คน',
              n === 1
                ? {
                    id: 'forward-success',
                    action: { label: 'ดูแชท', onAction: () => nav.push({ name: 'room', roomId: destination }) },
                  }
                : { id: 'forward-success' },
            );
          }
        },
        (id) => api.forwardReceipt(result.token, id),
      );
      queue.current = q;
      q.connection(navigator.onLine !== false);
      q.resume();
    } catch {
      setError('เริ่มส่งต่อไม่ได้ ลองอีกครั้ง');
    } finally {
      preparing.current = false;
      setBusy(false);
    }
  };

  useKeyboardInsets(dialog, () => {});
  const actions = useRef({ closeLayer, submit });
  useLayoutEffect(() => {
    actions.current = { closeLayer, submit };
  });
  useLayoutEffect(() => {
    const node = dialog.current!;
    closed.current = false;
    toast.dismiss('forward-success');
    node.showModal();
    if (!narrow) node.querySelector('input')?.focus();
    const network = () => {
      const value = navigator.onLine !== false;
      setOnline(value);
      queue.current?.connection(value);
    };
    const unregister = nav.interceptBack?.(() => actions.current.closeLayer());
    window.addEventListener('online', network);
    window.addEventListener('offline', network);
    return () => {
      closed.current = true;
      node.close();
      queue.current?.dispose();
      unregister?.();
      window.removeEventListener('online', network);
      window.removeEventListener('offline', network);
      if (token.current) release(token.current);
    };
  }, []);
  useEffect(() => {
    if (!progress?.until || !seconds) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(1000, Math.max(1, progress.until - Date.now())));
    return () => clearTimeout(timer);
  }, [progress?.until, seconds, now]);
  useEffect(() => {
    if (original?.deletedAt != null && !frozen && !busy && !closed.current) {
      close();
      toast('ข้อความนี้ถูกยกเลิกการส่งแล้ว');
    }
  }, [original?.deletedAt, frozen, busy]);
  const lastFocus = useRef<HTMLElement | null>(null);
  const show = (next: Panel) => {
    lastFocus.current = document.activeElement as HTMLElement;
    setPanel(next);
  };
  useLayoutEffect(() => {
    if (panel !== 'pick') dialog.current?.querySelector<HTMLElement>('[data-layer]')?.focus();
    else if (lastFocus.current) {
      lastFocus.current.focus();
      lastFocus.current = null;
    }
  }, [panel]);
  const details = panel === 'people';
  const review = panel === 'preview' || panel === 'confirm';
  const heading = {
    pick: 'ส่งต่อ',
    people: progress ? 'รายละเอียดการส่ง' : 'ผู้รับที่เลือก',
    preview: 'ตัวอย่างข้อความ',
    confirm: 'ข้อความต้นทางถูกแก้ไข',
    discard: progress ? 'ยกเลิกการส่งต่อที่เหลือ?' : 'ยกเลิกการส่งต่อ?',
  }[panel];
  let primary = picked.length ? `ส่ง (${picked.length})` : 'ส่ง';
  if (busy) primary = 'กำลังตรวจสอบ…';
  else if (terminal || (progress && !picked.length)) primary = 'ปิด';
  else if (phase === 'retry' || (phase === 'offline' && !progress?.until)) primary = 'ลองอีกครั้ง';
  else if (progress) primary = 'ส่งต่อ';
  return (
    <dialog
      ref={dialog}
      aria-label={heading}
      onCancel={(e) => {
        e.preventDefault();
        closeLayer();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) closeLayer();
      }}
      onKeyDown={(e) => {
        if (!media || !['ArrowLeft', 'ArrowRight'].includes(e.key)) e.stopPropagation();
        if (!e.defaultPrevented && e.key === 'Escape') {
          e.preventDefault();
          closeLayer();
        }
        if (!media && panel === 'pick' && e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
          e.preventDefault();
          void submit();
        }
      }}
      style={narrow ? { top: 'var(--vv-top,0px)', height: 'calc(100dvh - var(--kb,0px) - var(--vv-top,0px))' } : undefined}
      className={`fixed inset-0 max-h-none max-w-none overflow-hidden bg-bg text-ink backdrop:bg-ink/40 ${narrow ? 'm-0 w-full' : 'm-auto h-[min(720px,90dvh)] w-[480px] rounded-[28px] shadow-xl'}`}
    >
      <div
        className="relative flex h-full flex-col"
        style={narrow ? { paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'var(--safe-b,0px)' } : undefined}
      >
        <header inert={!!media} className="grid shrink-0 grid-cols-[44px_1fr_44px] items-center px-3 py-2">
          <button
            type="button"
            data-layer
            aria-label={panel === 'pick' ? 'ปิด' : 'กลับ'}
            disabled={panel === 'pick' && locked}
            onClick={closeLayer}
            className={tap + ' grid size-11 place-items-center disabled:opacity-40'}
          >
            {panel === 'pick' ? <X aria-hidden /> : <ArrowLeft aria-hidden />}
          </button>
          <h2 className="text-center text-title font-bold">{heading}</h2>
        </header>
        <div className="flex min-h-0 flex-1 flex-col" hidden={panel !== 'pick'} inert={panel !== 'pick'}>
          {!progress && (
            <div className="px-4 pb-2">
              <SearchField value={query} onChange={setQuery} label="ค้นหาเพื่อน" />
            </div>
          )}
          {picked.length > 0 && !terminal && (
            <div className="flex shrink-0 items-center gap-2 px-4 pb-2">
              <div ref={chips} className="flex min-w-0 flex-1 gap-2 overflow-x-auto">
                {picked.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    disabled={!removable}
                    onClick={() => toggle(c)}
                    aria-label={removable ? 'เอา ' + c.name + ' ออก' : c.name}
                    className={tap + ' flex min-h-10 shrink-0 items-center gap-1 bg-chip px-3 text-secondary'}
                  >
                    <span className="max-w-28 truncate">{c.name}</span>
                    {removable && <X aria-hidden size={16} />}
                  </button>
                ))}
              </div>
              {!progress && (
                <button type="button" className={tap + ' min-h-11 px-1 text-secondary font-bold'} onClick={() => show('people')}>
                  ดูทั้งหมด ({picked.length})
                </button>
              )}
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">
            {!progress && !query.trim() && recent.length > 0 && (
              <>
                <h3 className="py-2 text-secondary font-bold text-sub">แชทล่าสุด</h3>
                <div className="flex gap-1 overflow-x-auto pb-3">
                  {recent.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      disabled={locked}
                      aria-pressed={selected.has(c.id)}
                      onClick={() => toggle(c)}
                      className={
                        tap + ' relative flex w-20 shrink-0 flex-col items-center gap-1 py-2 text-caption aria-pressed:bg-chip'
                      }
                    >
                      <Photo c={c} />
                      <span className="w-full truncate px-1">{c.name}</span>
                      {selected.has(c.id) && (
                        <Check className="absolute right-2 top-1 rounded-full bg-primary text-on-primary" size={18} aria-hidden />
                      )}
                    </button>
                  ))}
                </div>
              </>
            )}
            {!progress && (
              <>
                {!query.trim() && !!available.length && <h3 className="py-2 text-secondary font-bold text-sub">เพื่อนทั้งหมด</h3>}
                {!filtered.length && (
                  <p className="py-8 text-center text-sub">
                    {!rooms ? 'กำลังโหลด…' : !available.length ? 'ยังไม่มีเพื่อนที่ส่งต่อได้' : 'ไม่พบรายชื่อ'}
                  </p>
                )}
                {filtered.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    disabled={locked}
                    aria-pressed={selected.has(c.id)}
                    className={line + ' ' + tap}
                    onClick={() => toggle(c)}
                  >
                    <Identity c={c} />
                    <span
                      className={`grid size-6 place-items-center rounded-full border ${selected.has(c.id) ? 'border-primary bg-primary text-on-primary' : 'border-sub'}`}
                    >
                      {selected.has(c.id) && <Check aria-hidden size={16} />}
                    </span>
                  </button>
                ))}
              </>
            )}
            {progress && (
              <div className="space-y-3 py-4">
                <p role="status" className="font-bold">
                  {progressLabel(progress, seconds)}
                </p>
                {locked && (
                  <progress
                    className="w-full accent-primary"
                    max={progress.total || 1}
                    value={progress.done}
                    aria-label="ความคืบหน้ารอบนี้"
                  />
                )}
                <p className="text-secondary">
                  {(Object.keys(counts) as Delivery[])
                    .filter((k) => counts[k])
                    .map((k) => labels[k] + ' ' + counts[k] + ' คน')
                    .join(' · ')}
                </p>
                <button className={tap + ' flex items-center gap-2 py-2 font-bold'} onClick={() => show('people')}>
                  ดูรายละเอียด <ChevronRight size={18} />
                </button>
                {!locked && seconds > 0 && <p>ส่งต่อได้ใน {seconds} วินาที</p>}
              </div>
            )}
          </div>
          <footer className="shrink-0 space-y-2 border-t border-line px-4 py-3">
            {(error || !online) && (
              <p role="alert" className="text-secondary text-danger">
                {online ? error : 'ออฟไลน์อยู่ เชื่อมต่ออินเทอร์เน็ตเพื่อลองอีกครั้ง'}
              </p>
            )}
            {edited && !progress && <p className="text-secondary font-bold">ข้อความต้นทางถูกแก้ไข</p>}
            <button
              type="button"
              onClick={() => show('preview')}
              className={tap + ' flex min-h-12 w-full items-center gap-2 bg-surface p-2 text-left text-secondary'}
            >
              {files[0] && (files[0].kind === 'image' || files[0].hasThumb) ? (
                <img
                  alt=""
                  className="size-10 rounded-lg object-cover"
                  src={fileUrl(files[0].id) + (files[0].hasThumb ? '/thumb' : '')}
                />
              ) : (
                <FileText size={20} aria-hidden />
              )}
              <span className="min-w-0 flex-1">
                {phrase && <strong className="block truncate">{phrase}</strong>}
                <span className="block truncate">{content.text}</span>
              </span>
              <ChevronRight aria-hidden size={18} />
            </button>
            <textarea
              aria-label="เพิ่มข้อความ"
              placeholder="เพิ่มข้อความ…"
              disabled={locked || !!progress}
              maxLength={MESSAGE_MAX}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={1}
              className={
                FOCUS_RING +
                ' block placeholder:text-placeholder max-h-24 min-h-11 w-full resize-none rounded-2xl bg-field-fill px-3 py-2 [field-sizing:content]'
              }
            />
            {progress && locked ? (
              <Button label="หยุดส่ง" kind="secondary" full onClick={() => queue.current?.stop()} />
            ) : (
              <Button
                full
                icon={terminal ? undefined : Forward}
                disabled={!terminal && (busy || (!progress && !picked.length) || (!!picked.length && (!online || seconds > 0)))}
                label={primary}
                onClick={() => submit()}
              />
            )}
          </footer>
        </div>
        {details && (
          <div className="min-h-0 flex-1 overflow-y-auto px-4">
            {chosen.map((c) => {
              const status = progress?.rows.get(c.id);
              if (progress && !status) return null;

              return (
                <div key={c.id} className={line}>
                  <Identity c={c} />
                  {status && <span className="text-secondary">{labels[status]}</span>}
                  {removable && status !== 'sent' && (
                    <button
                      type="button"
                      aria-label={'เอา ' + c.name + ' ออก'}
                      className={tap + ' grid size-11 place-items-center'}
                      onClick={() => toggle(c)}
                    >
                      <X size={20} />
                    </button>
                  )}
                </div>
              );
            })}
            {progress && locked && <Button full kind="secondary" label="หยุดส่ง" onClick={() => queue.current?.stop()} />}
          </div>
        )}
        {review && (
          <div inert={!!media} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-3">
            {files.length > 0 && (
              <div className="mx-auto w-[262px] overflow-hidden rounded-2xl bg-surface">
                <AttachmentBody
                  roomId={current.flags & FORWARDED ? null : message.roomId}
                  messageId={message.id}
                  files={viewAttachments(content)}
                  mine={false}
                  tabStop
                  overlayTime={null}
                  upload={undefined}
                  onCancel={() => {}}
                  onOpenMedia={(_, id) => setMedia(id)}
                />
              </div>
            )}
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{content.text}</p>
            {content.linkPreview?.url && firstUrl(content.text ?? '') === content.linkPreview.url && (
              <p className="text-sub">{content.linkPreview.title}</p>
            )}
          </div>
        )}
        {panel === 'discard' && (
          <p className="flex-1 px-5 py-4">
            {progress
              ? 'ส่งต่อสำเร็จแล้ว ' +
                counts.sent +
                ' คน เหลือ ' +
                picked.length +
                ' คน' +
                (counts.unknown || counts.sending
                  ? ' (รอยืนยัน ' + (counts.unknown + counts.sending) + ' คน คำขออาจยังสำเร็จ)'
                  : '') +
                ' หากออกจะกลับมาส่งต่อจากรายการนี้ไม่ได้'
              : 'หากออกจากหน้านี้ รายชื่อผู้รับและข้อความประกอบจะไม่ถูกเก็บไว้'}
          </p>
        )}
        {(panel === 'confirm' || panel === 'discard') && (
          <div inert={!!media} className="grid shrink-0 grid-cols-1 gap-3 p-4 min-[380px]:grid-cols-2">
            <GlassScope>
              <Button full kind="secondary" label={panel === 'discard' ? 'อยู่หน้านี้' : 'ยกเลิก'} onClick={closeLayer} />
              <Button
                full
                kind={panel === 'discard' ? 'danger' : 'primary'}
                label={panel === 'discard' ? 'ยกเลิกการส่งต่อ' : 'ส่งต่อ'}
                onClick={() => (panel === 'discard' ? close() : submit(true))}
              />
            </GlassScope>
          </div>
        )}
        {media && (
          <Viewer
            roomId={message.roomId}
            attachmentId={media}
            preview={{
              items: files
                .filter(isViewable)
                .map((a) => ({ ...a, messageId: current.id, createdAt: current.createdAt, senderId: current.senderId })),
              close: () => setMedia(''),
            }}
          />
        )}
      </div>
    </dialog>
  );
}
