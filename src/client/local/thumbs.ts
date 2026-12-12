import { useEffect, useState } from 'react';
import { THUMB_MAX_BYTES } from '@/shared/limits';
import { useLocal } from './context';
import { getOne, type AccountDb } from './db';

/** A stored thumb, or null when there is none (or no cache). */
export async function getThumb(db: AccountDb, id: string): Promise<Blob | null> {
  const row = await db.run('thumbs.get', (d) => getOne(d, 'thumbs', id));
  return row ? new Blob([row.data], { type: row.type }) : null;
}

/** Keeps a thumb the bubble showed, by attachment id with its room; one over `THUMB_MAX_BYTES` is not kept. */
export async function putThumb(db: AccountDb, id: string, roomId: string, blob: Blob): Promise<void> {
  if (db.closed || blob.size === 0 || blob.size > THUMB_MAX_BYTES) return;
  const data = await blob.arrayBuffer();
  await db.run('thumbs.put', (d) => d.put('thumbs', { id, roomId, type: blob.type, data }));
}

/** Fetches what the bubble just showed (the HTTP cache has it: thumbs are immutable) and keeps it. */
async function keepShown(db: AccountDb, id: string, roomId: string, url: string): Promise<void> {
  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    const size = Number(res.headers.get('content-length'));
    if (!res.ok || size > THUMB_MAX_BYTES) {
      void res.body?.cancel();
      return;
    }
    await putThumb(db, id, roomId, await res.blob());
  } catch {
    // offline or gone: kept next time it shows
  }
}

/**
 * The picture a media tile shows (spec 7.3): the thumb kept on this device (an object URL, revoked when
 * the tile goes), else the network one as before, kept once it has loaded. `src` is null while the device
 * is asked, so the placeholder shows and no request goes out for a thumb that is kept. Without a cache
 * (no account context, no IndexedDB, a local file) it is the network URL at once.
 */
export function useThumbSrc(id: string | null, roomId: string | null, url: string | null): { src: string | null; onLoad(): void; onError(): boolean } {
  const db = useLocal()?.db ?? null;
  const cacheable = db !== null && !db.closed && id !== null && roomId !== null && url !== null && !url.startsWith('blob:');
  const key = cacheable ? `${id}\n${url}` : null;
  const [found, setFound] = useState<{ key: string; src: string | null } | null>(null);

  useEffect(() => {
    if (key === null || !db || id === null) return;
    let live = true;
    let objectUrl: string | null = null;
    void getThumb(db, id).then((blob) => {
      if (!live) return;
      if (blob) objectUrl = URL.createObjectURL(blob);
      setFound({ key, src: objectUrl });
    });
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [db, id, key]);

  if (key === null) return { src: url, onLoad: () => {}, onError: () => false };
  const current = found?.key === key ? found : null;
  return {
    src: current === null ? null : (current.src ?? url),
    onLoad: () => {
      if (current !== null && current.src === null && db && id !== null && roomId !== null && url !== null) void keepShown(db, id, roomId, url);
    },
    // A kept thumb that does not decode: fall back to the network one.
    onError: () => {
      if (current?.src == null) return false;
      setFound({ key, src: null });
      return true;
    },
  };
}
