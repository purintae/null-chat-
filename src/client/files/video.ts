import { makePlaceholder, makeThumb, type PreparedFile } from './resize';

export const VIDEO_POSTER_TIMEOUT_MS = 10_000;
const POSTER_AT_S = 0.1;

/**
 * Video: duration, size, a poster frame and a placeholder. The method is the iPhone spike's: a `<video>`
 * attached to the page (visually hidden), muted, inline, `preload=auto`, explicit `load()`; wait for the
 * metadata, seek to 0.1 s, draw on `seeked`. A detached element that waits for `loadeddata` never fires
 * on iOS. When anything fails or 10 s pass, the video still sends, with what is known.
 */
export async function prepareVideo(file: File): Promise<PreparedFile> {
  const out: PreparedFile = {
    kind: 'video',
    blob: file,
    thumb: null,
    placeholder: null,
    width: null,
    height: null,
    durationMs: null,
    name: file.name || null,
    mime: file.type || 'video/mp4',
  };
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.preload = 'auto';
  video.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
  try {
    document.body.appendChild(video);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, VIDEO_POSTER_TIMEOUT_MS);
      let finished = false;
      function done(): void {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve();
      }
      video.addEventListener('error', done, { once: true });
      video.addEventListener(
        'loadedmetadata',
        () => {
          if (Number.isFinite(video.duration)) out.durationMs = Math.round(video.duration * 1000);
          if (video.videoWidth > 0 && video.videoHeight > 0) {
            out.width = video.videoWidth;
            out.height = video.videoHeight;
          }
          video.addEventListener(
            'seeked',
            () => {
              void drawPoster().then(done, done);
            },
            { once: true },
          );
          video.currentTime = out.durationMs !== null && out.durationMs / 1000 < POSTER_AT_S ? 0 : POSTER_AT_S;
        },
        { once: true },
      );
      video.src = url;
      video.load();
    });
  } catch {
    // keep whatever was learned
  } finally {
    video.remove();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
  return out;

  async function drawPoster(): Promise<void> {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!(w > 0 && h > 0)) return;
    out.thumb = await makeThumb(video, w, h);
    out.placeholder = makePlaceholder(video, w, h);
  }
}
