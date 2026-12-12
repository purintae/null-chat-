import { fileUrl } from './media';

/** What `saveFile` needs of `navigator` (a parameter so a test can stand in for it). */
export type ShareNav = { canShare?: (data: ShareData) => boolean; share?: (data: ShareData) => Promise<void> };

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };

/** The name to save a file under: its own, else its id with the extension its type says. */
export function fileNameOf(a: { id: string; name: string | null; mime: string }): string {
  if (a.name) return a.name;
  const ext = EXT[a.mime];
  return ext ? `${a.id}.${ext}` : a.id;
}

/** The file as a `File` (right name and type), which the share sheet needs. */
export async function fetchAsFile(a: { id: string; name: string | null; mime: string }, signal?: AbortSignal): Promise<File> {
  const res = await fetch(fileUrl(a.id), { credentials: 'same-origin', ...(signal ? { signal } : {}) });
  if (!res.ok) throw new Error(`file ${res.status}`);
  return new File([await res.blob()], fileNameOf(a), { type: a.mime });
}

/** A download through a throwaway link: the file keeps its name and the page stays where it is. */
export function downloadFile(url: string, name: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

/**
 * "บันทึกหรือแชร์" (R49): the share sheet with the file when the browser can share files, else a
 * download. `share` is called before anything is awaited, so it still runs inside the tap that
 * asked for it (iOS Safari refuses a share that comes after the tap's activation has lapsed): hand
 * it a `file` that is already fetched. Closing the sheet (AbortError) is an answer; any other
 * refusal falls back to a download. A missing `file` downloads.
 */
export function saveFile(o: { file: File | null; url: string; name: string; nav?: ShareNav; download?: (url: string, name: string) => void }): Promise<void> {
  const nav: ShareNav = o.nav ?? navigator;
  const download = o.download ?? downloadFile;
  const file = o.file;
  if (file && typeof nav.share === 'function' && nav.canShare?.({ files: [file] }) === true) {
    return nav.share({ files: [file] }).catch((err: unknown) => {
      if (!(err instanceof Error && err.name === 'AbortError')) download(o.url, o.name);
    });
  }
  download(o.url, o.name);
  return Promise.resolve();
}
