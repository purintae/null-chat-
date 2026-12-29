import { FORWARDED } from '@/shared/forward';
import { SILENT } from '@/shared/protocol';
import { canReact, useReactions } from './reactions/ReactionContext';
import { ReactionPills } from './reactions/ReactionPills';
import { isDoubleTap, type Tap, DOUBLE_TAP_MS } from '../lib/zoom';
import { BellOff, Forward, Ellipsis, RefreshCw, Reply, SmilePlus } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { canForward, createLongPress, hasActions, swallowReleaseClick, swipeArmed, swipeMove, swipeOffset, swipeStart, type MessageActions, type SwipeTrack } from '../lib/messageActions';
import { splitLinks } from '../lib/linkify';
import type { OutboxStatus } from '../files/outbox';
import { clockTime } from '../lib/format';
import { isMedia, viewAttachments } from '../lib/media';
import type { MsgStatus } from '../lib/messageStatus';
import { statusText } from '../lib/messageStatus';
import { messageGap } from '../lib/room';
import type { LocalMessage } from '../store';
import { FOCUS_RING } from '../ui/Button';
import { useLayout } from '../ui/layout';
import { Marked } from '../ui/Marked';
import { LinkPreviewCard } from './LinkPreviewCard';
import { AttachmentBody, TimePill, UploadLine, type OpenMedia } from './AttachmentBubble';

export interface ReplyPreview {
  senderName: string;
  /** null when the original is not in memory yet. */
  text: string | null;
  deleted: boolean;
}

/** The hint every message's bubble is described by (Timeline renders it once). */
export const MENU_HINT_ID = 'message-menu-hint';

interface Props {
  message: LocalMessage;
  mine: boolean;
  /** Starts a group (another sender, or more than 5 min since the last): 12 px above it, else 4 (spec 7.2). */
  groupStart: boolean;
  /** The line under the bubble: my latest message's status, or a failed send's retry (`showsStatusLine`). */
  showStatus: boolean;
  /** Only for my own messages. */
  status: MsgStatus | null;
  reply: ReplyPreview | null;
  highlighted: boolean;
  /** The words it was found by, while it is the search's current result: marked wherever the search looks. */
  words?: string[];
  /** What its menu offers (`messageActions`); reply also allows the swipe. */
  actions: MessageActions;
  /** Its menu is open: the bubble is lifted over the haze. */
  lifted: boolean;
  /** Being edited in the composer (D11): ringed. */
  editing: boolean;
  /** The list's one tab stop (roving tabindex, spec 13). */
  tabStop: boolean;
  /** What its files are doing (my pending message with files); undefined once it is confirmed. */
  upload: OutboxStatus | undefined;
  /** Its pictures' thumbs may stay on this device. */
  keepThumbs?: boolean;
  retryDisabled?: boolean;
  onRetry(): void;
  /** ✕ on a file still being prepared or uploaded. */
  onCancel(): void;
  /** A picture or video was tapped (Task 16 opens the viewer). */
  onOpenMedia: OpenMedia;
  onJumpToReply(): void;
  /** Opens the message menu against the bubble: long press, right click, "…", Enter or the ContextMenu key. */
  onOpenMenu(anchor: HTMLElement): void;
  /** Swiped to reply (D9). */
  onSwipeReply(): void;
  /** The hover "ตอบกลับ" button (desktop): the same reply as the swipe. */
  onReply?(): void;
  onForward?(): void;
  /** The bubble (or the quote in it) took focus: it becomes the list's tab stop. */
  onFocused(): void;
}

/** A bubble at rest: shared, so setting it again re-renders nothing. */
const AT_REST = { offset: 0, armed: false };

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * One message (spec 7.2, Figma 02 / D8 / D9 / D11): a bubble, radius 20, padding 14/9, at most 75%
 * wide. Long Thai with no spaces and long URLs wrap inside it (`overflow-wrap: anywhere`), never past
 * the screen. The time sits at its bottom right, after "แก้ไขแล้ว" once edited. Under my latest
 * message, its status (a polite live region, so sending → sent → read is read out); under a failed
 * send, a danger line that sends it again with the same id.
 *
 * Its menu (spec 4.4 A) opens on a long press (touch, pen), a right click or the "…" that shows on
 * hover where there is a mouse, and Enter or the ContextMenu key. The bubble's text can't be
 * selected (no iOS callout over the menu); the menu copies the whole message. Swiped right past
 * 60 px and let go, it replies; never from the screen's left edge (iOS's back swipe), never with
 * reduced motion, and a vertical drag stays a scroll (`touch-action: pan-y`).
 */
export function MessageItem(p: Props) {
  const { message, mine, actions } = p;
  // As it was when the bubble came on screen: an older stretch that joins the latest messages does not turn to
  // this device for pictures that already show, which would blank them for a moment.
  const [keepThumbs] = useState(p.keepThumbs ?? true);
  // Off the phone the bubble may be narrower than the room is wide (desktop spec 5.3).
  const narrow = useLayout() === 'narrow';
  const capWidth = narrow ? 'max-w-[75%]' : 'max-w-[min(65%,480px)]';
  const deleted = message.deletedAt !== null;
  const failed = message.status === 'failed';
  const reactions = useReactions();
  const [heart, setHeart] = useState(0);
  useEffect(() => {
    if (!heart) return;
    const timer = setTimeout(() => setHeart(0), 550);
    return () => clearTimeout(timer);
  }, [heart]);
  const enabled = canReact(reactions, message);
  const allowForward = !!p.onForward && canForward(message);
  const menuable = hasActions(actions) || enabled || allowForward;
  const lastTap = useRef<Tap | null>(null);
  const down = useRef<Tap | null>(null);
  const files = deleted ? [] : viewAttachments(message);
  const hasFiles = files.length > 0;
  const caption = !deleted && message.text !== null && message.text.trim() !== '' ? message.text : null;
  // Nothing but pictures and videos: the time sits on the picture (Figma P2), not in a bar under it.
  const timeOnMedia = hasFiles && caption === null && !failed && p.reply === null && p.upload === undefined && files.every(isMedia);
  const going = hasFiles && p.upload !== undefined && p.upload.kind !== 'failed';
  const mediaOnly = hasFiles && caption === null && p.reply === null && files.every(isMedia);
  const card = deleted ? null : message.linkPreview;
  /** Edge to edge, 262 wide (Figma P8): a bubble with files or a link preview; its text and time carry their own padding. */
  const wide = hasFiles || card !== null;
  const bubble = mine ? 'bg-bubble-mine text-on-mine' : 'bg-bubble-peer text-ink';
  const meta = mine ? 'text-mine-meta' : 'text-peer-meta';
  const timeContent = (
    <>
      {!deleted && message.editedAt !== null && <span>แก้ไขแล้ว</span>}
      {/* Only the sender is told: to the friend it is a message like any other. */}
      {!deleted && mine && !!(message.flags & SILENT) && (
        <span className="flex items-center">
          <BellOff aria-hidden className="size-[12px] shrink-0" />
          <span className="sr-only">ส่งแบบเงียบ</span>
        </span>
      )}
      <time dateTime={new Date(message.createdAt).toISOString()}>{clockTime(message.createdAt)}</time>
    </>
  );

  const bubbleRef = useRef<HTMLDivElement>(null);
  const latest = useRef(p);
  useEffect(() => {
    latest.current = p;
  });
  /** The finger holding the bubble, for the click its release sends. */
  const holding = useRef<number | null>(null);
  const [press] = useState(() =>
    createLongPress({
      onFire: () => {
        swipe.current = null;
        setSlide(AT_REST);
        // Before the menu exists, so this runs ahead of the menu's own press-outside listener:
        // the release must neither close the menu it opens nor jump to a quote under the finger.
        if (holding.current !== null) swallowReleaseClick(window, holding.current);
        if (bubbleRef.current) latest.current.onOpenMenu(bubbleRef.current);
      },
    }),
  );
  const swipe = useRef<SwipeTrack | null>(null);
  /** The press moved the bubble sideways: the click that ends it is a swipe's, not a tap on a link. */
  const slid = useRef(false);
  const [slide, setSlide] = useState(AT_REST);
  const sliding = slide.offset > 0;

  // A press on its way to a menu also ends when the list itself scrolls (a pan that sent no
  // pointercancel); listened to only while a finger is down. Only the list: iOS scrolls the window
  // and the visual viewport on its own (toolbars, the keyboard), which is no reason to drop a hold.
  const unlisten = useRef<(() => void) | null>(null);
  const endPress = () => {
    press.end();
    unlisten.current?.();
    unlisten.current = null;
  };
  useEffect(
    () => () => {
      press.end();
      unlisten.current?.();
    },
    [press],
  );

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    slid.current = false;
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    const target = e.target as Element;
    down.current = enabled && target.closest('[data-reaction-text]') && !target.closest('a,button')
      ? {x: e.clientX, y: e.clientY, t: e.timeStamp} : null;
    if (!down.current) lastTap.current = null;
    if (menuable) {
      endPress();
      holding.current = e.pointerId;
      press.down(e.clientX, e.clientY);
      const list = e.currentTarget.closest('[data-chat-scroller]');
      if (list) {
        const stop = () => press.end();
        list.addEventListener('scroll', stop, { passive: true });
        unlisten.current = () => list.removeEventListener('scroll', stop);
      }
    }
    swipe.current = actions.reply && !reducedMotion() ? swipeStart(e.clientX, e.clientY) : null;
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    press.move(e.clientX, e.clientY);
    const t = swipe.current;
    if (!t) return;
    const next = swipeMove(t, e.clientX, e.clientY);
    swipe.current = next.phase === 'ignored' ? null : next;
    const offset = swipeOffset(next);
    const armed = swipeArmed(next);
    if (offset > 0) slid.current = true;
    // (Moves come faster than renders: compare with what was last asked for, not the rendered state.)
    setSlide((cur) => (cur.offset === offset && cur.armed === armed ? cur : offset === 0 && !armed ? AT_REST : { offset, armed }));
  }
  function onPointerEnd(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    endPress();
    const t = swipe.current;
    swipe.current = null;
    const origin = down.current;
    down.current = null;
    const tap = {x:e.clientX, y:e.clientY, t:e.timeStamp};
    if (enabled && origin && !slid.current && e.type === 'pointerup' &&
        tap.t - origin.t < DOUBLE_TAP_MS && Math.hypot(tap.x - origin.x, tap.y - origin.y) <= 8) {
      if (isDoubleTap(lastTap.current, tap)) {
        lastTap.current = null;
        reactions?.select(message, '❤️');
        setHeart(n => n + 1);
      } else lastTap.current = tap;
    } else lastTap.current = null;
    if (t && e.type === 'pointerup' && swipeArmed(t)) p.onSwipeReply();
    setSlide(AT_REST);
  }

  const onLinkClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!slid.current) return;
    slid.current = false;
    e.preventDefault();
  };
  const linked = useMemo(() => (caption === null ? null : splitLinks(caption)), [caption]);
  const { words } = p;
  const marked = (text: string) => (words ? <Marked text={text} words={words} /> : text);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget || !menuable) return;
    if (e.key === 'Enter' || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      p.onOpenMenu(e.currentTarget);
    }
  }

  // Lifted (spec 7.2, R5): over the haze, a shadow and 2% larger; with reduced motion it only stays clear of the haze.
  const lift = p.lifted ? 'z-30 motion-safe:scale-[1.02] motion-safe:shadow-lg' : '';
  let ring = '';
  if (p.editing) ring = 'ring-2 ring-sub';
  else if (p.highlighted) ring = 'ring-2 ring-ink ring-offset-2 ring-offset-bg';

  return (
    <div
      id={`msg-${message.id}`}
      className={`group/msg flex flex-col rounded-[12px] pointer-fine:hover:bg-surface ${mine ? 'items-end' : 'items-start'}`}
      style={{ marginTop: messageGap(p.groupStart) }}
    >
      <div className={`relative flex ${capWidth} min-w-0`}>
        {/* Revealed as the bubble slides right (D9): a chip with the reply arrow, filled once letting go replies. */}
        {sliding && (
          <span
            aria-hidden
            style={{ opacity: Math.min(1, slide.offset / 48) }}
            className={`absolute top-1/2 left-1 flex size-7 -translate-y-1/2 items-center justify-center rounded-full ${slide.armed ? 'bg-ink text-bg' : 'bg-chip text-ink'}`}
          >
            <Reply className="size-4" />
          </span>
        )}
        <div
          ref={bubbleRef}
          data-msg-id={message.id}
          tabIndex={p.tabStop ? 0 : -1}
          aria-describedby={menuable ? MENU_HINT_ID : undefined}
          onFocus={p.onFocused}
          onKeyDown={onKeyDown}
          onContextMenu={(e) => {
            if (!menuable) return;
            e.preventDefault();
            p.onOpenMenu(e.currentTarget);
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          style={sliding ? { translate: `${slide.offset}px 0` } : undefined}
          // A failed send fades to 75% (FAILED_BUBBLE_OPACITY): Figma's 55% left its text under AA.
          // It snaps back with an ease-out and no overshoot (spec 10.4); it follows the finger with no lag.
          className={`relative flex max-w-full min-w-0 flex-col rounded-[20px] select-none [-webkit-touch-callout:none] [touch-action:pan-y_pinch-zoom] ${
            sliding ? 'transition-[scale,box-shadow]' : 'transition-[scale,box-shadow,translate]'
          } duration-200 ease-out ${wide ? 'w-[262px] overflow-hidden' : 'gap-[4px] px-[14px] py-[9px]'} ${bubble} ${failed ? 'opacity-75' : ''} ${lift} ${ring} ${FOCUS_RING}`}
        >
          {heart > 0 && !deleted && (
            <span key={heart} aria-hidden className="reaction-heart pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[inherit] text-[32px]">❤️</span>
          )}
          {!deleted && !!(message.flags & FORWARDED) && (
            <span className={`flex items-center gap-1 text-caption ${meta} ${wide ? 'px-[14px] py-2' : ''}`}>
              <Forward aria-hidden className="size-4" />ส่งต่อ
            </span>
          )}
          {p.reply && !deleted && (
            <div className={wide ? 'px-[14px] pt-[9px]' : 'contents'}>
              <ReplyQuote reply={p.reply} mine={mine} tabStop={p.tabStop} onJump={p.onJumpToReply} />
            </div>
          )}
          {hasFiles && (
            <AttachmentBody
              roomId={message.flags & FORWARDED || !keepThumbs ? null : message.roomId}
              messageId={message.id}
              mine={mine}
              files={files}
              words={words}
              tabStop={p.tabStop}
              overlayTime={timeOnMedia ? <TimePill>{timeContent}</TimePill> : null}
              upload={p.upload}
              onOpenMedia={p.onOpenMedia}
              onCancel={p.onCancel}
            />
          )}
          {deleted ? (
            <p className={`text-body ${meta}`}>ยกเลิกข้อความแล้ว</p>
          ) : (
            linked !== null && (
              <p data-reaction-text="" className={`text-body whitespace-pre-wrap [overflow-wrap:anywhere] ${wide ? `px-[14px] pt-[9px] ${card ? 'pb-[9px]' : ''}` : ''}`}>
                {linked.map((part, i) =>
                  part.href === null ? (
                    <Fragment key={i}>{marked(part.text)}</Fragment>
                  ) : (
                    <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" draggable={false} tabIndex={p.tabStop ? 0 : -1} onClick={onLinkClick} className="cursor-pointer underline">
                      {marked(part.text)}
                    </a>
                  ),
                )}
              </p>
            )
          )}
          {card && <LinkPreviewCard preview={card} mine={mine} words={words} tabStop={p.tabStop} time={failed ? null : timeContent} onLinkClick={onLinkClick} />}
          {/* A failed send has no time: it never reached the server (Figma D11). */}
          {/* While its files go there is no time yet (Figma P6): the row keeps its space (invisible) so nothing
              moves at the ack, except under a picture alone, where the time later lands on the picture. */}
          {!failed && !timeOnMedia && !(going && mediaOnly) && !card && (
            <p aria-hidden={going || undefined} className={`flex justify-end gap-[6px] text-meta whitespace-nowrap ${meta} ${hasFiles ? 'px-[14px] pt-[4px] pb-[9px]' : ''} ${going ? 'invisible' : ''}`}>{timeContent}</p>
          )}
        </div>
        {/* Where there is a mouse, "…" shows beside the bubble on hover (spec 4.4 A). Out of the tab order
            (Enter on the bubble does the same); still there for a screen reader's touch navigation. */}
        {(menuable || (actions.reply && p.onReply && !narrow)) && (!p.lifted || (enabled && !narrow)) && (
          <div className={`${p.lifted ? 'invisible' : ''} pointer-events-none absolute top-1/2 flex -translate-y-1/2 items-center ${mine ? 'right-full mr-1 flex-row' : 'left-full ml-1 flex-row'}`}>
            {/* The hover reply is the desktop's (R25): on the phone width it is not there at all, so the
                phone's accessibility tree is as before; the swipe and the menu reply there. */}
            {enabled && !narrow && (
              <button type="button" aria-label="ส่งรีแอคชัน" data-quick-reactions="" tabIndex={-1}
                onClick={e => p.onOpenMenu(e.currentTarget)}
                className="pointer-events-none flex size-8 cursor-pointer items-center justify-center rounded-full text-sub opacity-0 hover:bg-chip pointer-fine:group-hover/msg:pointer-events-auto pointer-fine:group-hover/msg:opacity-100">
                <SmilePlus aria-hidden className="size-5" />
              </button>
            )}
            {actions.reply && p.onReply && !narrow && (
              <button
                type="button"
                tabIndex={-1}
                aria-label="ตอบกลับ"
                onClick={p.onReply}
                className="pointer-events-none flex size-8 cursor-pointer items-center justify-center rounded-full text-sub opacity-0 hover:bg-chip pointer-fine:group-hover/msg:pointer-events-auto pointer-fine:group-hover/msg:opacity-100"
              >
                <Reply aria-hidden className="size-5" />
              </button>
            )}
            {allowForward && !narrow && (
              <button type="button" aria-label="ส่งต่อ" tabIndex={p.tabStop ? 0 : -1} onClick={p.onForward}
                className="pointer-events-none flex size-8 cursor-pointer items-center justify-center rounded-full text-sub opacity-0 hover:bg-chip focus-visible:opacity-100 pointer-fine:group-hover/msg:pointer-events-auto pointer-fine:group-hover/msg:opacity-100">
                <Forward aria-hidden className="size-5" />
              </button>
            )}
            {menuable && (
              <button
                type="button"
                tabIndex={-1}
                aria-label="ตัวเลือกข้อความ"
                aria-haspopup="menu"
                onClick={() => bubbleRef.current && p.onOpenMenu(bubbleRef.current)}
                className="pointer-events-none flex size-8 cursor-pointer items-center justify-center rounded-full text-sub opacity-0 hover:bg-chip pointer-fine:group-hover/msg:pointer-events-auto pointer-fine:group-hover/msg:opacity-100"
              >
                <Ellipsis aria-hidden className="size-5" />
              </button>
            )}
          </div>
        )}
      </div>

      {!deleted && !!message.reactions?.items.length && (
        <ReactionPills message={message} mine={mine} tabStop={p.tabStop} />
      )}
      {mine && hasFiles && p.upload ? (
        <UploadLine upload={p.upload} onRetry={p.onRetry} onRemove={p.onCancel} />
      ) : null}
      {mine && p.showStatus && failed && !(hasFiles && p.upload) && (
        <button
          type="button"
          disabled={p.retryDisabled}
          onClick={p.onRetry}
          // A text line to the eye, a 32 px target to the finger (spec 13).
          className={`flex min-h-[32px] cursor-pointer items-center gap-[6px] rounded-full text-meta text-danger ${FOCUS_RING}`}
        >
          <RefreshCw aria-hidden className="size-[14px] shrink-0" />
          {p.retryDisabled ? 'ส่งไม่สำเร็จ' : 'ส่งไม่สำเร็จ · แตะเพื่อส่งอีกครั้ง'}
        </button>
      )}
      {mine && p.showStatus && !failed && p.status && !(hasFiles && p.upload) && (
        <p aria-live="polite" className="mt-[4px] text-meta text-sub">
          {statusText[p.status]}
        </p>
      )}
    </div>
  );
}

/**
 * The replied-to message inside the bubble (Figma "Reply quote"): a bar, the name in bold and one
 * or two lines of its text. Tapping it jumps there. In the tab order only with its bubble.
 */
function ReplyQuote({ reply, mine, tabStop, onJump }: { reply: ReplyPreview; mine: boolean; tabStop: boolean; onJump(): void }) {
  const tone = mine ? 'bg-on-mine/10 focus-visible:outline-on-mine' : 'bg-chip focus-visible:outline-ink';
  const bar = mine ? 'bg-on-mine/70' : 'bg-peer-meta';
  return (
    <button
      type="button"
      tabIndex={tabStop ? 0 : -1}
      onClick={onJump}
      className={`flex max-w-full cursor-pointer gap-2 self-start overflow-clip rounded-[10px] py-[6px] pr-[10px] text-left text-caption focus-visible:outline-2 focus-visible:outline-offset-2 ${tone}`}
    >
      <span aria-hidden className={`w-[3px] shrink-0 self-stretch rounded-[2px] ${bar}`} />
      <span className="flex min-w-0 flex-col">
        <span className="font-bold">{reply.senderName}</span>
        <span className="line-clamp-2 [overflow-wrap:anywhere]">{reply.deleted ? 'ยกเลิกข้อความแล้ว' : (reply.text ?? 'ข้อความต้นทาง')}</span>
      </span>
    </button>
  );
}
