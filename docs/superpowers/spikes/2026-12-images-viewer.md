# Spike: image resize, video poster and viewer on iPhone

Date: 2026-12-12

## Setup

- Temporary page `/__spike/media` on dev (signed in or out, client route outside the shell), removed afterwards.
- Resize: `createImageBitmap(file, { imageOrientation: 'from-image' })` -> canvas -> `toBlob('image/jpeg', 0.85)` at
  2048, 640 and 24 px long edge (never upscaled), showing size and time. Poster: hidden `<video>` -> a frame ->
  canvas. Viewer: full-screen image with pinch-zoom (touch events, `touch-action: none`), swipe, and save through
  `navigator.share({ files })`.
- Device: the owner's iPhone, Safari (the page showed "standalone: no" in her screenshot, so not the home-screen app), 2026-12-12. Dev
  versions 86cb2c81 (round 1) and 800cc937 (poster fix, round 2).

## Results

| Check | Result |
|---|---|
| 1. 48 MP camera photo resized to 2048 / 640 / 24 px | Pass: no hang or crash, orientation correct |
| 2. HEIC picked from the library | Arrives as `image/jpeg` (iOS converts on pick), resized fine |
| 3. Video poster + duration, first attempt (`loadeddata` then `currentTime = 0.1`, element detached) | Failed: "timeout 10s" |
| 3b. Video poster, fixed method 1 (element attached to the DOM, `muted`, `playsinline`, `preload=metadata`, explicit `load()`, wait for `loadedmetadata` then set `currentTime = 0.1` then `seeked`) | Pass: `IMG_1023.mov`, `video/quicktime`, 10.52 MB, duration 8.22 s, poster in 222 ms. Steps: load()@2ms > loadstart@18 > loadedmetadata@124 > set currentTime@124 > loadeddata@158 > canplay@158 > seeked@159 > draw@210 |
| R2 test MP4 in `<video src>` | Loads and plays (00:01 / -00:28); mid-clip seek not confirmed (curl showed Range 206) |
| 4. Pinch-zoom in the viewer vs whole-page zoom | Not answered yet |
| 5. Edge swipe from the left in the viewer | Not answered yet |
| 6. Save button, share sheet with "Save Image" | Not answered yet |

Items 4-6 roll into the owner's Task 18 device walk and a controller iOS Simulator check before Task 16.

Known behaviour from the project's notes (not measured here): in the home-screen app an edge swipe fires `popstate`;
in Safari the page reloads instead.

## Decision

- Task 14 resize: `createImageBitmap(file, { imageOrientation: 'from-image' })` -> canvas -> JPEG quality 0.85
  at `IMAGE_LONG_EDGE` / `THUMB_LONG_EDGE` / `PLACEHOLDER_EDGE`. Close the bitmap and zero the canvas size after
  use. Fallback when `createImageBitmap` or `toBlob` fails: send the original as a file and tell the user.
  HEIC needs no special handling because iOS hands over JPEG.
- Poster: method 1 (seeked-based) with the element attached to the DOM, muted, `playsinline`, explicit `load()`;
  wait for `loadedmetadata`, set `currentTime = 0.1`, draw on `seeked`; keep a timeout and report where it stopped.
  Method 2 (`play()` then pause after the first `timeupdate`) is a documented fallback only; it was not needed.
  A detached element that waits for `loadeddata` must not be used.
- Task 16 viewer: it stays a layer on the navigator stack, and back (including the edge-swipe `popstate` in the
  home-screen app) closes it; it does not rely on Safari edge-swipe, which reloads the page. The viewer closes through the
  navigator's `back()`, which calls `history.back()` (the plan's design, R15). The spike's own page also called
  `history.back()` on its close button, but its edge-swipe behaviour was not observed (item 5 is open).

## Notes and caveats

- Only Safari (not standalone) was tested; the home-screen app and the three viewer behaviours (4-6) are still open.
- The spike page, route wiring and test code were removed and dev redeployed (by the controller).
