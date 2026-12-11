import { RefreshCw } from 'lucide-react';
import type { MsgStatus } from '../lib/messageStatus';
import { statusText } from '../lib/messageStatus';
import { messageGap } from '../lib/room';
import type { LocalMessage } from '../store';
import { FOCUS_RING } from '../ui/Button';

export interface ReplyPreview {
  senderName: string;
  /** null when the original is not in memory yet. */
  text: string | null;
  deleted: boolean;
}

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
  onRetry(): void;
  onJumpToReply(): void;
  /** Opens the message menu anchored at the bubble (Task 10: long press, right click, keyboard). */
  onOpenMenu(anchor: HTMLElement): void;
}

function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
}

/**
 * One message (spec 7.2, Figma 02 / D11): a bubble, radius 20, padding 14/9, at most 75% wide.
 * Long Thai with no spaces and long URLs wrap inside it (`overflow-wrap: anywhere`), never past
 * the screen. The time sits at its bottom right, after "แก้ไขแล้ว" once edited. Under my latest
 * message, its status (a polite live region, so sending → sent → read is read out); under a failed
 * send, a danger line that sends it again with the same id.
 */
export function MessageItem({ message, mine, groupStart, showStatus, status, reply, highlighted, onRetry, onJumpToReply }: Props) {
  const deleted = message.deletedAt !== null;
  const failed = message.status === 'failed';
  const bubble = mine ? 'bg-bubble-mine text-on-mine' : 'bg-bubble-peer text-ink';
  const meta = mine ? 'text-mine-meta' : 'text-peer-meta';

  return (
    <div id={`msg-${message.id}`} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`} style={{ marginTop: messageGap(groupStart) }}>
      <div
        // A failed send fades to 75% (FAILED_BUBBLE_OPACITY): Figma's 55% left its text under AA.
        className={`flex max-w-[75%] min-w-0 flex-col gap-[4px] rounded-[20px] px-[14px] py-[9px] transition-shadow ${bubble} ${failed ? 'opacity-75' : ''} ${
          highlighted ? 'ring-2 ring-ink ring-offset-2 ring-offset-bg' : ''
        }`}
      >
        {reply && !deleted && <ReplyQuote reply={reply} mine={mine} onJump={onJumpToReply} />}
        {deleted ? (
          <p className={`text-body ${meta}`}>ยกเลิกข้อความแล้ว</p>
        ) : (
          <p className="text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</p>
        )}
        {/* A failed send has no time: it never reached the server (Figma D11). */}
        {!failed && (
          <p className={`flex justify-end gap-[6px] text-meta whitespace-nowrap ${meta}`}>
            {!deleted && message.editedAt !== null && <span>แก้ไขแล้ว</span>}
            <time dateTime={new Date(message.createdAt).toISOString()}>{clock(message.createdAt)}</time>
          </p>
        )}
      </div>

      {mine && showStatus && failed && (
        <button
          type="button"
          onClick={onRetry}
          // A text line to the eye, a 32 px target to the finger (spec 13).
          className={`flex min-h-[32px] cursor-pointer items-center gap-[6px] rounded-full text-meta text-danger ${FOCUS_RING}`}
        >
          <RefreshCw aria-hidden className="size-[14px] shrink-0" />
          ส่งไม่สำเร็จ · แตะเพื่อส่งอีกครั้ง
        </button>
      )}
      {mine && showStatus && !failed && status && (
        <p aria-live="polite" className="mt-[4px] text-meta text-sub">
          {statusText[status]}
        </p>
      )}
    </div>
  );
}

/**
 * The replied-to message inside the bubble (Figma "Reply quote"): a bar, the name in bold and one
 * or two lines of its text. Tapping it jumps there.
 */
function ReplyQuote({ reply, mine, onJump }: { reply: ReplyPreview; mine: boolean; onJump(): void }) {
  const tone = mine ? 'bg-on-mine/10 focus-visible:outline-on-mine' : 'bg-chip focus-visible:outline-ink';
  const bar = mine ? 'bg-on-mine/70' : 'bg-peer-meta';
  return (
    <button
      type="button"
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
