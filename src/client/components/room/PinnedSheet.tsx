import { Copy, PinOff } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { copyText } from '../../lib/clipboard';
import { splitLinks } from '../../lib/linkify';
import { viewAttachments } from '../../lib/media';
import { MISS_TEXT, type Miss } from '../../lib/pins';
import { isViewable, viewerStamp } from '../../lib/viewer';
import { useNav } from '../../nav/NavProvider';
import type { LocalMessage } from '../../store';
import { BottomSheet } from '../../ui/BottomSheet';
import { Button, FOCUS_RING } from '../../ui/Button';
import { toast } from '../../ui/toast';
import { AttachmentBody } from '../AttachmentBubble';
import { LinkPreviewCard } from '../LinkPreviewCard';
import { Viewer } from '../Viewer';

/**
 * A pinned message the list can not be scrolled to (offline, not loaded, too slow): the whole of it, to read,
 * copy, open and unpin. It closes by itself when the message is no longer pinned.
 *
 * Its files are shown from the server only (no `roomId`, so no thumb is kept on this device): the room keeps
 * thumbs for the messages it holds, and this one is not among them.
 */
export default function PinnedSheet({
  roomId,
  message,
  unsent,
  meId,
  peerName,
  miss,
  canUnpin,
  onUnpin,
  onClose,
  onClosed,
}: {
  roomId: string;
  /** Undefined once it is not pinned any more. */
  message: LocalMessage | undefined;
  /** It was unsent: its words leave the screen at once, not at the end of the sheet's way out. */
  unsent: boolean;
  meId: string;
  peerName: string;
  miss: Miss;
  canUnpin: boolean;
  onUnpin(): void;
  /** The reader closed it. */
  onClose(): void;
  /** It is off the screen. */
  onClosed(): void;
}) {
  const nav = useNav();
  const [kept, setKept] = useState(message);
  if (message && message !== kept) setKept(message);
  const [open, setOpen] = useState(true);
  const [media, setMedia] = useState('');
  const shown = unsent ? undefined : kept;
  const pinned = message !== undefined;

  const latest = useRef({ media, onClose, onClosed });
  useLayoutEffect(() => {
    latest.current = { media, onClose, onClosed };
  });
  const leave = () => {
    setOpen(false);
    latest.current.onClose();
  };
  // Back takes the top layer away: the picture, then the sheet; never the room under them.
  useEffect(() => nav.interceptBack?.(() => (latest.current.media ? setMedia('') : leave())), []);
  useEffect(() => {
    if (!shown) latest.current.onClosed();
  }, [shown]);

  const parts = useMemo(() => splitLinks(shown?.text ?? ''), [shown?.text]);
  if (!shown) return null;
  const files = viewAttachments(shown);

  return (
    <BottomSheet
      open={open && pinned}
      // Under a picture nothing but the picture closes.
      busy={media !== ''}
      title="ข้อความที่ปักหมุด"
      onClose={leave}
      onClosed={onClosed}
    >
      <div data-pinned-sheet className="flex flex-col gap-[16px]">
        <p className="text-caption text-sub">
          <span className="font-semibold text-ink">{shown.senderId === meId ? 'คุณ' : peerName}</span> · <time dateTime={new Date(shown.createdAt).toISOString()}>{viewerStamp(shown.createdAt, Date.now())}</time>
        </p>
        {files.length > 0 && (
          <div className="w-[262px] max-w-full overflow-hidden rounded-[20px] bg-bubble-peer">
            <AttachmentBody
              roomId={null}
              messageId={shown.id}
              mine={false}
              files={files}
              tabStop
              overlayTime={null}
              upload={undefined}
              onOpenMedia={(_, id) => setMedia(id)}
              onCancel={() => {}}
            />
          </div>
        )}
        {shown.text && (
          <p className="text-body whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
            {parts.map((part, i) =>
              part.href === null ? (
                part.text
              ) : (
                <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className={`cursor-pointer underline ${FOCUS_RING}`}>
                  {part.text}
                </a>
              ),
            )}
          </p>
        )}
        {shown.linkPreview && (
          <div className="w-[262px] max-w-full overflow-hidden rounded-[20px] bg-bubble-peer pt-[9px]">
            <LinkPreviewCard preview={shown.linkPreview} mine={false} tabStop time={null} onLinkClick={() => {}} />
          </div>
        )}
        <p className="text-caption text-sub">{MISS_TEXT[miss]}</p>
        {(shown.text || canUnpin) && (
          <div className="flex flex-wrap gap-[8px]">
            {shown.text && (
              <Button
                kind="secondary"
                size="md"
                icon={Copy}
                label="คัดลอก"
                onClick={() => void copyText(shown.text ?? '').then((ok) => toast(ok ? 'คัดลอกแล้ว' : 'ทำไม่สำเร็จ ลองอีกครั้ง'))}
              />
            )}
            {canUnpin && <Button kind="secondary" size="md" icon={PinOff} label="เอาหมุดออก" onClick={onUnpin} />}
          </div>
        )}
        {media && (
          <PictureLayer close={() => setMedia('')}>
            <Viewer
              roomId={roomId}
              attachmentId={media}
              preview={{
                items: shown.attachments.filter(isViewable).map((a) => ({ ...a, messageId: shown.id, createdAt: shown.createdAt, senderId: shown.senderId })),
                close: () => setMedia(''),
              }}
            />
          </PictureLayer>
        )}
      </div>
    </BottomSheet>
  );
}

/**
 * The whole screen, over the sheet: a native modal dialog goes to the browser's top layer, so neither the
 * sheet's width, its clipping nor its movement holds it. It stays inside the sheet in the page, whose focus
 * trap then lets it be; no key or finger on it reaches the sheet.
 */
function PictureLayer({ close, children }: { close(): void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="ดูรูปและวิดีโอจากข้อความที่ปักหมุด"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      className="fixed inset-0 m-0 size-full max-h-none max-w-none overflow-hidden border-0 bg-media-bg p-0"
    >
      {children}
    </dialog>
  );
}
