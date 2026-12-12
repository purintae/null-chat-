import { IMAGE_LONG_EDGE, PLACEHOLDER_EDGE, PLACEHOLDER_MAX_CHARS, THUMB_LONG_EDGE, THUMB_MAX_BYTES } from '@/shared/limits';
import type { AttachmentKind } from '@/shared/files';

/** A file ready to upload: the bytes to send, an optional thumbnail, and what a bubble needs before the real file loads. */
export interface PreparedFile {
  kind: AttachmentKind;
  blob: Blob;
  thumb: Blob | null;
  placeholder: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  name: string | null;
  mime: string;
}

const JPEG_QUALITY = 0.85;
const PLACEHOLDER_QUALITY = 0.5;

/** Fit inside a square of `edge` px, keeping the aspect. Never upscales and never returns 0. */
export function fitWithin(w: number, h: number, edge: number): { w: number; h: number } {
  const long = Math.max(w, h);
  if (long <= edge) return { w, h };
  const k = edge / long;
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** HEIC/HEIF by type or extension: sent as a file (the browser cannot decode it everywhere). */
export function isHeic(file: File): boolean {
  return /^image\/hei[cf]$/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

/** The original bytes, unchanged, as a download. */
export function prepareFile(file: File): PreparedFile {
  return {
    kind: 'file',
    blob: file,
    thumb: null,
    placeholder: null,
    width: null,
    height: null,
    durationMs: null,
    name: file.name || null,
    mime: file.type || 'application/octet-stream',
  };
}

function scaledCanvas(source: CanvasImageSource, w: number, h: number, whiteFirst: boolean): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  // JPEG has no alpha: without a white ground a transparent PNG turns black.
  if (whiteFirst) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(source, 0, 0, w, h);
  return canvas;
}

function release(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob(resolve, type, quality));

/** The picture as a JPEG whose long edge is at most `edge`; null when the browser could not make one. */
export async function encodeJpeg(source: CanvasImageSource, sw: number, sh: number, edge: number): Promise<Blob | null> {
  const { w, h } = fitWithin(sw, sh, edge);
  const canvas = scaledCanvas(source, w, h, true);
  if (!canvas) return null;
  try {
    return await toBlob(canvas, 'image/jpeg', JPEG_QUALITY);
  } finally {
    release(canvas);
  }
}

/** A 24 px blurred stand-in as a data URL, or null when it is too long to keep. */
export function makePlaceholder(source: CanvasImageSource, sw: number, sh: number): string | null {
  const { w, h } = fitWithin(sw, sh, PLACEHOLDER_EDGE);
  const canvas = scaledCanvas(source, w, h, true);
  if (!canvas) return null;
  try {
    const url = canvas.toDataURL('image/jpeg', PLACEHOLDER_QUALITY);
    return url.length > PLACEHOLDER_MAX_CHARS ? null : url;
  } catch {
    return null;
  } finally {
    release(canvas);
  }
}

/** The 640 px thumb; null when it fails or is over the cap. */
export async function makeThumb(source: CanvasImageSource, sw: number, sh: number): Promise<Blob | null> {
  try {
    const b = await encodeJpeg(source, sw, sh, THUMB_LONG_EDGE);
    return b && b.size > 0 && b.size <= THUMB_MAX_BYTES ? b : null;
  } catch {
    return null;
  }
}

const withExt = (name: string, ext: string): string => (/\.[^./]+$/.test(name) ? name.replace(/\.[^./]+$/, ext) : `${name}${ext}`);

/**
 * Shrinks a picture for sending. Re-encoding is deliberate: it strips EXIF/GPS. A GIF keeps its bytes
 * (animation) and gets a first-frame thumb. Null when the browser cannot decode or encode it (and for
 * HEIC/HEIF): the caller then sends the original through `prepareFile` and says so.
 */
export async function prepareImage(file: File): Promise<PreparedFile | null> {
  if (isHeic(file) || typeof createImageBitmap !== 'function') return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { width, height } = bitmap;
    if (!(width > 0 && height > 0)) return null;
    const thumb = await makeThumb(bitmap, width, height);
    const placeholder = makePlaceholder(bitmap, width, height);
    if (file.type === 'image/gif') {
      return { kind: 'image', blob: file, thumb, placeholder, width, height, durationMs: null, name: file.name || null, mime: 'image/gif' };
    }
    const main = await encodeJpeg(bitmap, width, height, IMAGE_LONG_EDGE);
    if (!main || main.size === 0) return null;
    const out = fitWithin(width, height, IMAGE_LONG_EDGE);
    return {
      kind: 'image',
      blob: main,
      thumb,
      placeholder,
      width: out.w,
      height: out.h,
      durationMs: null,
      name: file.name ? withExt(file.name, '.jpg') : null,
      mime: 'image/jpeg',
    };
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}
