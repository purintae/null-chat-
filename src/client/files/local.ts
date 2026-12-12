import type { LocalAttachment } from '../store';
import type { PreparedFile } from './resize';

/** The sender's own view of files being sent. Each `previewUrl` must be revoked (store.releasedPreviewUrls tells when). */
export function toLocalAttachments(files: PreparedFile[], newKey: () => string): LocalAttachment[] {
  return files.map((f) => {
    const preview = f.thumb ?? (f.kind === 'image' ? f.blob : null);
    return {
      localId: newKey(),
      kind: f.kind,
      mime: f.mime,
      size: f.blob.size,
      name: f.name,
      width: f.width,
      height: f.height,
      durationMs: f.durationMs,
      placeholder: f.placeholder,
      previewUrl: preview ? URL.createObjectURL(preview) : null,
    };
  });
}
