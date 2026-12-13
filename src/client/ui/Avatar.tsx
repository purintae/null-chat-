import { useState } from 'react';
import { fileUrl } from '../lib/media';
import { useNetworkEpoch } from '../lib/networkEpoch';

/** The first letter of a name, upper-case ('?' for an empty one). Profile names start with a letter. */
export function initialOf(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toLocaleUpperCase() : '?';
}

const CIRCLE = {
  40: 'size-10 text-secondary',
  48: 'size-12 text-body',
  56: 'size-14 text-title',
  96: 'size-24 text-title-lg',
} as const;

/** The online dot, sitting on the circle's lower right, ringed in `bg` (spec 10.3). */
const DOT = {
  40: 'size-2.5 right-0 bottom-0',
  48: 'size-3 right-0 bottom-0',
  56: 'size-3.5 right-0 bottom-0',
  96: 'size-5 right-1 bottom-1',
} as const;

/**
 * A circle with the name's initial on `avatar`, or the profile photo when there is one (`avatarId`). The photo covers
 * the circle once it has loaded; until then, and when it fails to load, the initial shows. A failed photo tries again
 * once the network is back (lib/networkEpoch). Decorative but for "online".
 */
export function Avatar({
  name,
  size,
  online = false,
  avatarId = null,
}: {
  name: string;
  size: 40 | 48 | 56 | 96;
  online?: boolean;
  avatarId?: string | null;
}) {
  const epoch = useNetworkEpoch();
  const [failed, setFailed] = useState<{ id: string; epoch: number } | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const photo = avatarId !== null && !(failed?.id === avatarId && failed.epoch === epoch) ? avatarId : null;
  const covered = photo !== null && loadedId === photo;
  return (
    <span className="relative inline-flex shrink-0">
      <span
        aria-hidden
        className={`flex items-center justify-center rounded-full bg-avatar font-bold text-ink select-none ${CIRCLE[size]} ${covered ? 'invisible' : ''}`}
      >
        {initialOf(name)}
      </span>
      {photo !== null && (
        <img
          key={photo}
          src={fileUrl(photo)}
          alt=""
          draggable={false}
          onLoad={() => setLoadedId(photo)}
          onError={() => setFailed({ id: photo, epoch })}
          className={`absolute inset-0 size-full rounded-full object-cover select-none ${covered ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
      {online && (
        <>
          <span aria-hidden className={`absolute rounded-full bg-online ring-2 ring-bg ${DOT[size]}`} />
          <span className="sr-only">ออนไลน์</span>
        </>
      )}
    </span>
  );
}
