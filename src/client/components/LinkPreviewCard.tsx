import { useState, type MouseEvent, type ReactNode } from 'react';
import type { LinkPreview } from '@/shared/files';
import { cardLabel, siteLine } from '../lib/linkify';
import { fileUrl } from '../lib/media';
import { useNetworkEpoch } from '../lib/networkEpoch';
import { MarkedName } from '../ui/Marked';

/**
 * The link preview inside a bubble (spec 7.2, Figma P8 / P8.2): the lower part of the same bubble, edge to
 * edge, with no fill or border of its own. A picture banner (1.91:1, always reserved, so nothing moves when it
 * loads), then the site, the title and the description (two lines each at most), then the time at the bottom
 * right. A link with no picture, or whose picture fails, has a hairline in its place (a failed picture tries
 * again once the network is back, lib/networkEpoch). The picture and the three
 * lines make one link that opens in a new tab; the time is not part of it. `dir="auto"` on the text: a page
 * written right to left, or in another script, must not reorder the card.
 */
export function LinkPreviewCard(p: {
  preview: LinkPreview;
  mine: boolean;
  /** The words its message was found by: marked in the title, the only part of a card that is searched. */
  words?: string[];
  /** The list's one tab stop: the link is in the tab order only with its bubble. */
  tabStop: boolean;
  /** The bubble's time (and "แก้ไขแล้ว"); null on a message that has none. */
  time: ReactNode;
  /** A click that ends a swipe or a long press is not a tap on the link. */
  onLinkClick(e: MouseEvent<HTMLAnchorElement>): void;
}) {
  const { preview, mine } = p;
  const epoch = useNetworkEpoch();
  const [failed, setFailed] = useState<{ id: string; epoch: number } | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const imageId = preview.image?.id ?? null;
  const showImage = imageId !== null && !(failed?.id === imageId && failed.epoch === epoch);
  const meta = mine ? 'text-mine-meta' : 'text-peer-meta';
  const hairline = mine ? 'bg-on-mine/20' : 'bg-ink/14';
  const quiet = mine ? 'bg-on-mine/10' : 'bg-chip';
  const title = preview.title?.trim() ?? '';
  const description = preview.description?.trim() ?? '';

  return (
    <div className="flex flex-col">
      <a
        href={preview.url}
        target="_blank"
        rel="noopener noreferrer"
        draggable={false}
        tabIndex={p.tabStop ? 0 : -1}
        aria-label={cardLabel(preview)}
        onClick={p.onLinkClick}
        className={`flex cursor-pointer flex-col focus-visible:outline-2 focus-visible:-outline-offset-2 ${mine ? 'focus-visible:outline-on-mine' : 'focus-visible:outline-ink'}`}
      >
        {showImage ? (
          <span aria-hidden className={`relative block aspect-[262/137] w-full overflow-hidden ${quiet}`}>
            <img
              key={imageId}
              src={fileUrl(imageId)}
              alt=""
              draggable={false}
              onLoad={() => setLoadedId(imageId)}
              onError={() => setFailed({ id: imageId, epoch })}
              className={`absolute inset-0 size-full object-cover transition-opacity duration-200 motion-reduce:transition-none ${loadedId === imageId ? 'opacity-100' : 'opacity-0'}`}
            />
          </span>
        ) : (
          <span aria-hidden className="block px-[14px]">
            <span className={`block h-px ${hairline}`} />
          </span>
        )}
        <span className="flex min-w-0 flex-col gap-[2px] px-[14px] pt-[8px]">
          <span dir="auto" className={`block truncate text-meta font-bold ${meta}`}>
            {siteLine(preview)}
          </span>
          {title !== '' && (
            <MarkedName dir="auto" text={title} words={p.words} on={mine ? 'mine' : 'peer'} className="text-secondary/[20px] font-bold [overflow-wrap:anywhere]" />
          )}
          {description !== '' && (
            <span dir="auto" className={`line-clamp-2 text-caption [overflow-wrap:anywhere] ${meta}`}>
              {description}
            </span>
          )}
        </span>
      </a>
      <p className={`flex justify-end gap-[6px] px-[14px] pt-[2px] pb-[7px] text-meta whitespace-nowrap ${meta}`}>{p.time}</p>
    </div>
  );
}
