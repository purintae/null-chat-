import { makePlaceholder, makeThumb, type PreparedFile } from './resize';

export const VIDEO_POSTER_TIMEOUT_MS = 10_000;
const POSTER_AT_S = 0.1;
const FRAME_WAIT_MS = 500;
const SAMPLE_EDGE = 16;
const UNIFORM_TOLERANCE = 8;

/**
 * True when every pixel is within a small tolerance of the first one: the white fill of a canvas nothing was
 * drawn on, or an all-black frame. An empty image counts as uniform. Pure, so it is unit-tested.
 */
export function isUniformImage(img: { data: ArrayLike<number> }): boolean {
  const d = img.data;
  if (d.length < 4) return true;
  for (let i = 4; i + 2 < d.length; i += 4) {
    if (Math.abs(d[i]! - d[0]!) > UNIFORM_TOLERANCE || Math.abs(d[i + 1]! - d[1]!) > UNIFORM_TOLERANCE || Math.abs(d[i + 2]! - d[2]!) > UNIFORM_TOLERANCE) return false;
  }
  return true;
}

/** Draws the current frame small and asks `isUniformImage`. A canvas that cannot be read counts as blank. */
function frameIsBlank(video: HTMLVideoElement): boolean {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE_EDGE;
    canvas.height = SAMPLE_EDGE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return true;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, SAMPLE_EDGE, SAMPLE_EDGE);
    ctx.drawImage(video, 0, 0, SAMPLE_EDGE, SAMPLE_EDGE);
    return isUniformImage(ctx.getImageData(0, 0, SAMPLE_EDGE, SAMPLE_EDGE));
  } catch {
    return true;
  }
}

/** Resolves once the browser has presented a frame (or after a short wait); iOS has none right after `seeked`. */
function nextFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, FRAME_WAIT_MS);
    const done = (): void => {
      clearTimeout(timer);
      resolve();
    };
    if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(done);
    else requestAnimationFrame(() => setTimeout(done, 50));
  });
}

/** Plays muted until a frame is presented, then pauses: the second try when the seeked frame was blank. */
async function playOneFrame(video: HTMLVideoElement): Promise<void> {
  try {
    const frame = nextFrame(video);
    await video.play();
    await frame;
  } catch {
    // play() refused: the caller's blank check decides
  } finally {
    video.pause();
  }
}

/**
 * Video: duration, size, a poster frame and a placeholder. The method is the iPhone spike's: a `<video>`
 * attached to the page, muted, inline, `preload=auto`, explicit `load()`; wait for the metadata, seek to
 * 0.1 s, draw on `seeked`. A detached element that waits for `loadeddata` never fires on iOS, and a 1 px
 * invisible off-screen one is never painted, so the frame it draws is blank: the element is a real, nearly
 * transparent box on screen, the draw waits for a presented frame, and a blank frame gets one muted-play
 * retry. Still blank: the video sends with no poster (the bubble's dark tile). When anything fails or 10 s
 * pass, the video still sends, with what is known.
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
  video.style.cssText = 'position:fixed;left:0;top:0;width:160px;height:90px;opacity:0.01;pointer-events:none;z-index:-1';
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
    await nextFrame(video);
    if (frameIsBlank(video)) {
      await playOneFrame(video);
      if (frameIsBlank(video)) return;
    }
    out.thumb = await makeThumb(video, w, h);
    out.placeholder = makePlaceholder(video, w, h);
  }
}
