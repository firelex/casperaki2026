# Fast video renderer — design

Date: 2026-11-29. Repos: `casperaki-video` (firelex/casperaki-video, the renderer) and `casperaki` (the brain, caller).

## Intent

The 3D videos (the casting show and the avatar music video) render far slower than they need to. The owner wants a
much faster renderer (the faster the better: the videos are to be offered publicly, so render time is user waiting
time and GPU cost) **without losing flexibility**: the videos will keep changing and gain more settings, so the scene
code must stay the single, easy-to-change source of what a video looks like. Speed means less waiting per video and
cheaper iteration on looks.

## How it works today

`casperaki-video/src/render.ts` renders with Remotion: per video it runs webpack (`bundle()`), opens up to 8 headless
Chrome tabs (`concurrency = min(8, cpus/2)`), and for every frame Remotion seeks the page to that frame, waits, takes a
screenshot through the DevTools protocol and pipes the images to ffmpeg's CPU x264 encoder (`codec: 'h264'`). 3D is
drawn on the RTX via `gl: 'angle-egl'` (ANGLE → D3D12 under WSL; env in `~/.config/casperaki/brain.env`); a software
GL renderer is refused unless `allowSoftwareGl`.

The scenes (`src/casting/CastingVideo.tsx`, `src/dancefloor/AvatarVideo.tsx`) are React Three Fiber inside
`@remotion/three`'s `ThreeCanvas`, and every frame is a pure function of the frame number (`useCurrentFrame()` →
`t = frame / fps`; no `useFrame`, no running state). Assets load through `delayRender`/`continueRender`
(`useAvatars`, `useDanceClips`, `useActionClips`, `useCastingAssets`). On top of the 3D sit **HTML overlays**: the
lyric band and logo (`src/shared/Overlay.tsx`), the karaoke lyrics (`src/casting/CastingLyrics.tsx`), the white flash,
`LogoReveal` and `EndCard` (in `CastingVideo.tsx`), using CSS gradients, `drop-shadow` filters, a CSS mask and
Google fonts (`src/shared/fonts.ts`). The soundtrack is an `<Audio>` element.

The brain calls `renderCastingVideo` / `renderAvatarVideo` (`apps/brain/src/video/videoService.ts`,
`src/tasks/tasks.ts`); those signatures are the contract.

## Goals

- The 3D render step at least **5× faster** than today for the same video, same size and quality (target 5–10×).
- Scene code unchanged in spirit: a new video feature is still written once, as React/three scene code, and the fast
  renderer picks it up with no extra work.
- Same output as today: H.264 + AAC MP4, same frame rate (30), same sizes, preview (half size) and full quality,
  landscape and portrait.
- Brain unchanged: `renderCastingVideo` / `renderAvatarVideo` keep their requests and results.

## Non-goals

- No change to the script, voices, singing, song render or anything else before the video step.
- No new game engine, no Rust/native rewrite, no new look. Pixel-identical output to Remotion is not required;
  visually the same is.
- No real-time / interactive playback.

## Anti-goals (failure even if it works)

- Two sources of truth for a scene (a "fast copy" of a scene that drifts from the preview version).
- Silent quality loss: software GL, dropped frames, lower bitrate or missing overlays without a loud error.
- Fallbacks: if the fast path fails, the render fails with a clear message. No "fall back to Remotion".

## Approaches considered

- **A. Own render loop around the same scenes — CHOSEN by the owner.** Drive the existing scene components ourselves
  in one long-lived page per worker, read each finished frame straight from the GPU canvas and stream raw pixels to
  ffmpeg encoding on the RTX (NVENC). Expected 5–10×; ~2–4 days; we own a small runner and must handle the overlays.
- B. Tune Remotion only (bundle once, fewer tabs, faster x264 preset): ~2–3×, a day, cannot reach the big jump.
- C. Render outside a browser (three.js in Node, native renderer): bigger rewrite for the avatar loaders, fonts and
  overlays, little extra speed. Dropped.

## Design

### 1. Measure first (baseline)

Before changing anything, time one casting video and one avatar video at preview and full quality with today's
renderer and record per-stage time (bundle, page load + asset load, frames, encode). Record the numbers in this
folder's plan. This is the number the new renderer must beat by 5×, and it tells us whether page setup or per-frame
work dominates.

### 2. A frame host instead of Remotion's runtime (scene code stays)

A small module provides the parts of the `remotion` API the scenes use — `useCurrentFrame`, `useVideoConfig`,
`staticFile`, `delayRender` / `continueRender` / `cancelRender`, `AbsoluteFill`, `Img`, `Audio` — backed by a frame
counter the runner controls. In the fast-render bundle the imports of `remotion` and `@remotion/three` resolve to it
(a webpack/vite alias), so the scene files are not edited. `ThreeCanvas` becomes an R3F `Canvas` with
`frameloop="never"`, `preserveDrawingBuffer`, the requested size and GPU GL, and the runner calls R3F's `advance()` per
frame. The Remotion Studio and `renderMedia` keep working untouched for previewing scenes, so the same scene file
serves both.

### 3. Overlays drawn on a canvas

Reading pixels off the GL canvas skips the HTML overlays, so the overlays become **canvas-2D draw functions**
(`drawOverlay(ctx, t, layout, …)`) — lyric band, logo, karaoke lyrics with the ball, flash, logo reveal, end card —
using the same timing helpers they use now (`lyricAt`, `flashAt`, `endCardStart`, …). The React overlay components
are replaced by one thin component that draws these functions onto a `<canvas>`, so Remotion previews and fast renders
share one implementation. Fonts are loaded and awaited before frame 0 (`document.fonts.load`); CSS effects map to
canvas equivalents (drop-shadow → `shadowBlur`, the logo mask → compositing). Each frame the runner composites GL
canvas + overlay canvas into the output frame.

### 4. The runner

- **Bundle once** per source version (cache keyed by a hash of the bundle inputs), not per video.
- Node starts headless Chrome with the same GPU flags as today (`angle-egl`, the WSL env) and keeps the software-GL
  refusal (read `UNMASKED_RENDERER_WEBGL` before frame 0; refuse llvmpipe/SwiftShader unless `allowSoftwareGl`).
- **N workers** (Chrome pages), each rendering one contiguous range of frames. N is a setting, default chosen from the
  benchmark (expected 2–3: they share one GPU). Each worker loads the props and assets once, waits for every
  `delayRender` to clear, then loops: set frame → `advance()` → draw overlays → read RGBA (`readPixels` of the composite)
  → send to Node as a binary WebSocket message on localhost (no base64, no screenshots).
- Node pipes each worker's raw frames into its own ffmpeg (`-f rawvideo -pix_fmt rgba` → `h264_nvenc`, quality set so
  preview and full match today's look), giving one segment per worker; then ffmpeg concatenates the segments (stream
  copy) and muxes the soundtrack (the same audio file the composition plays today) as AAC.
- Progress reports, cancel, and errors keep today's behaviour: any worker error, missing asset, wrong frame count or
  ffmpeg failure aborts the whole render with a clear message and cleans up its temp folder.

### 5. Switch-over

`renderCastingVideo` and `renderAvatarVideo` use the new runner; `renderMedia` is no longer used for them (stills such
as `AvatarStill` may stay on Remotion). Deploy as usual (engine commit → brain dep bump → `deploy.sh`).

## Checks

- Same-frame comparison: render a set of frames (one per casting stage: logo reveal, backstage, corridor, stage
  door, judges, performance with karaoke, verdicts, end card) through Remotion and through the new runner; they must
  look the same (automatic image-difference threshold plus the owner's eye on a side-by-side).
- Frame count = ceil(duration × 30); audio in sync at start and end.
- Timing: the baseline videos again, at least 5× faster on the render step.
- A software-GL environment is refused.

## Decided

- Approach A (owner). Keep Remotion for previews; the scene files are shared, not copied.
- H.264 MP4 output, 30 fps, today's sizes and the two qualities.

## Calls made after the builder check (correctable)

- **What the 5× is measured on:** the whole `renderCastingVideo` / `renderAvatarVideo` call — staging, bundle, page
  and asset load, frames, encode, concat and mux — because that is what the owner waits for. The baseline records each
  stage. If setup turns out to dominate, it is in scope: e.g. fewer workers, or loading assets once and sharing them
  between workers, rather than moving the target to frames only.
- **Hair and cloth springs (avatar video only) — IN SCOPE (owner 2026-11-29: "the faster the better, we want to offer
  this publicly"):** `src/dancefloor/springs.ts` re-simulates 0.5 s from rest on every frame because Remotion renders
  out of order. In the fast runner the frame host tells the scene that frames arrive in order, and the springs step
  once per frame, settling with today's 0.5 s re-simulation at the start of each worker's range. The motion differs
  slightly (springs carry history past 0.5 s), which is acceptable; Remotion previews keep today's re-simulation; the
  scene file stays the single source, used by both runners.
- **Where the code is edited:** `casperaki-video` is part of the Casperaki music system, so it follows the Casperaki
  exception: it is edited and committed on datigator (as its recent commits are) and pushed to GitHub promptly; the
  benchmark and frame comparisons run there on the RTX.

## Left to the builder (my calls, correctable)

- The exact alias mechanism and module layout of the frame host.
- The number of workers and the NVENC quality settings (from the benchmark and the comparison check).
- How frames travel to Node (WebSocket proposed; anything without base64/screenshots is fine).
- Whether the composite is done on the GL side (overlay as a texture) or by drawing both canvases into a third.
