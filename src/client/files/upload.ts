import { ApiError, api, type CreateAttachmentBody } from '../api';
import type { PreparedFile } from './resize';

const abortError = () => new DOMException('aborted', 'AbortError');

/** One PUT with upload progress (fetch has none). Same origin, so the session cookie goes along. */
function put(url: string, body: Blob, type: string | null, signal: AbortSignal, onProgress?: (sent: number, total: number) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    const finish = (fn: () => void) => {
      signal.removeEventListener('abort', onAbort);
      fn();
    };
    xhr.open('PUT', url);
    xhr.withCredentials = true;
    if (type) xhr.setRequestHeader('Content-Type', type);
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded, e.total);
      };
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return finish(resolve);
      let code: string | undefined;
      try {
        const e = (JSON.parse(xhr.responseText) as { error?: unknown }).error;
        if (typeof e === 'string') code = e;
      } catch {
        // no JSON body
      }
      finish(() => reject(new ApiError(xhr.status, code)));
    };
    xhr.onerror = () => finish(() => reject(new ApiError(0, 'network')));
    xhr.ontimeout = xhr.onerror;
    xhr.onabort = () => finish(() => reject(abortError()));
    signal.addEventListener('abort', onAbort, { once: true });
    xhr.send(body);
  });
}

/** The create body for a prepared file. Unknown values are left out. */
export function createBody(p: PreparedFile): CreateAttachmentBody {
  return {
    kind: p.kind,
    mime: p.mime,
    size: p.blob.size,
    hasThumb: p.thumb !== null,
    ...(p.name ? { name: p.name } : {}),
    ...(p.width !== null ? { width: p.width } : {}),
    ...(p.height !== null ? { height: p.height } : {}),
    ...(p.durationMs !== null ? { durationMs: p.durationMs } : {}),
    ...(p.placeholder ? { placeholder: p.placeholder } : {}),
  };
}

/**
 * Creates the row, uploads the bytes (progress covers these only) and then the thumb. Resolves with the
 * attachment id. Fails with ApiError (status 0 = network; 507 storage_full; 413 too_large) or an AbortError.
 */
export async function uploadOne(
  roomId: string,
  p: PreparedFile,
  onProgress: (sent: number, total: number) => void,
  signal: AbortSignal,
): Promise<string> {
  if (signal.aborted) throw abortError();
  const { id } = await api.createAttachment(roomId, createBody(p));
  await put(`/api/attachments/${encodeURIComponent(id)}/blob`, p.blob, null, signal, onProgress);
  // Declared with hasThumb, so a thumb that cannot be stored fails the file (the row would promise one it lacks).
  if (p.thumb) await put(`/api/attachments/${encodeURIComponent(id)}/thumb`, p.thumb, p.thumb.type || 'image/jpeg', signal);
  return id;
}
