import { isHeic, prepareFile, prepareImage, type PreparedFile } from './resize';
import { prepareVideo } from './video';

export interface Prepared {
  file: PreparedFile;
  /** A picture the browser could not shrink: it goes as a file, and the UI should say so. */
  resizeFailed: boolean;
}

/** What the picker calls for every chosen file. `asFile` is the user's "send as file" choice. */
export async function prepareForSend(file: File, asFile = false): Promise<Prepared> {
  if (asFile || isHeic(file)) return { file: prepareFile(file), resizeFailed: false };
  if (file.type.startsWith('image/')) {
    const img = await prepareImage(file);
    return img ? { file: img, resizeFailed: false } : { file: prepareFile(file), resizeFailed: true };
  }
  if (file.type.startsWith('video/')) return { file: await prepareVideo(file), resizeFailed: false };
  return { file: prepareFile(file), resizeFailed: false };
}
