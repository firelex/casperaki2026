# Fast Video Renderer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render the casting and avatar videos at least 5× faster (whole render call) with our own frame loop around
the unchanged scene code, frames read off the GPU and encoded with NVENC.

**Architecture:** The scenes keep importing `remotion` / `@remotion/three`; a fast bundle (esbuild) aliases those
imports to a small *frame host* we control. Node starts N headless Chrome pages (workers), each renders a contiguous
frame range in order, composites the GL canvas with a canvas-2D overlay layer, and streams raw RGBA over a localhost
WebSocket into its own `ffmpeg -c:v h264_nvenc`; the segments are concatenated and the soundtrack muxed. Remotion
Studio keeps working for previews because the scene files are shared.

**Tech Stack:** TypeScript, React 19, React Three Fiber 9, three 0.187, esbuild 0.28, puppeteer-core, ws 8, ffmpeg
(h264_nvenc), vitest 2.

**Spec:** `docs/superpowers/specs/2026-11-29-fast-video-renderer-design.md` (read it first).

**Where:** all code in `~/apps/casperaki-video` (firelex/casperaki-video, branch `main`), edited and committed on
datigator and pushed promptly (push needs `git -c url."https://github.com/".insteadOf=git@github.com: push`). Brain
changes (Task 8) in `~/apps/casperaki`, branch `feat/full-flow`. The casperaki tree is shared with other sessions:
commit only your own paths (`git commit -- <paths>`), never leave anything staged.

## Global Constraints

- Output: H.264 + AAC MP4, 30 fps (`FPS` in `src/Root.tsx`), today's sizes (`LAYOUTS`), `quality: 'preview'` = half
  size (scale 0.5), `'full'` = scale 1; landscape and portrait.
- `renderCastingVideo` / `renderAvatarVideo` keep their request types and results; all their input checks stay.
- Fail loud: no fallbacks (no "fall back to Remotion", no default when a value is missing, no silent catch). Every
  failure aborts the whole render with a message naming what failed, kills all Chrome pages and ffmpeg processes, and
  removes the temp folder.
- Software GL (`/llvmpipe|swiftshader|softpipe|software/i` on the WebGL renderer name) is refused unless
  `allowSoftwareGl`.
- GPU flags: `--use-gl=angle --use-angle=gl-egl` plus the process env from brain.env (`GALLIUM_DRIVER=d3d12`,
  `LD_LIBRARY_PATH=/usr/lib/wsl/lib`).
- Scene files are the single source: no fast-only copy of a scene. Remotion Studio and `renderMedia` must still work
  for every composition.
- Target: whole render call ≥ 5× faster than the Task 1 baseline for the same video, size and quality.

## Review Focus

- A Chrome page crashes or ffmpeg exits mid-render → the render rejects naming the worker and frame range; no orphan
  Chrome/ffmpeg processes (test in Task 5).
- Two renders at once (the brain can run more than one video task) → separate ports, temp folders and ffmpeg
  processes; the bundle cache is written atomically (test in Task 4 and Task 5).
- Fonts not yet loaded on frame 0 → wrong glyphs; the host waits for `document.fonts` before frame 0 (test in Task 3).
- Length off by a frame or audio longer than video → output has exactly `durationInFrames` frames and audio cut to
  `durationInFrames / 30` s (test in Task 5).
- NVENC session limit (consumer GPUs cap concurrent encodes) → ffmpeg's error is surfaced as "the GPU refused another
  video encoder (NVENC session limit?)", never retried on CPU (test in Task 5 via a fake ffmpeg that exits with that
  message).

---

### Task 1: Timing hooks and the baseline

**Files:**
- Modify: `src/render.ts` (`renderComposition`, both request types)
- Create: `scripts/bench-render.mjs`
- Test: `test/render-options.test.ts`

**Interfaces:**
- Produces: optional `onTiming?: (stage: string, seconds: number) => void` on `AvatarRenderRequest` and
  `CastingRenderRequest`; stages reported: `'stage'` (copying files), `'bundle'`, `'frames'` (Remotion: the whole
  `renderMedia`), later also `'load'`, `'encode'`, `'mux'` from the fast runner. `scripts/bench-render.mjs
  --casting|--avatar [--full]` prints one JSON line `{video, quality, totalSeconds, stages: {...}}`.

- [ ] **Step 1:** Test `'reports no timing for a request it refuses'`: a request with `concurrency: 0` and an
  `onTiming` spy rejects and the spy was never called.
- [ ] **Step 2:** Run `pnpm vitest run test/render-options.test.ts` → the new test fails to type-check/compile
  (`onTiming` unknown).
- [ ] **Step 3:** Add `onTiming` and time the stages in `renderComposition` (`performance.now()` around staging,
  `bundle`, `renderMedia`).
- [ ] **Step 4:** Run the test file → PASS.
- [ ] **Step 5:** Write `scripts/bench-render.mjs` (built from `scripts/render-casting-demo.mjs`; the avatar case uses
  `demoAvatarInput` the same way `scripts/render-avatar-demo.mjs` does). `pnpm build`, then with the brain.env GPU
  vars exported run casting preview, casting full, avatar preview, avatar full. Record the four JSON lines in a
  "Baseline" section at the end of this plan file.
- [ ] **Step 6:** Commit (`feat: render timing hooks and a benchmark script`) and push.

### Task 2: The frame host

**Files:**
- Create: `src/fast/host/remotion.tsx`, `src/fast/host/three.tsx`, `src/fast/host/state.ts`
- Create: `src/shared/frameOrder.ts`
- Test: `test/fast-host.test.ts`

**Interfaces:**
- `state.ts`: `setFrame(n: number)`, `getFrame(): number`, `setConfig(c: { width: number; height: number; fps:
  number; durationInFrames: number; scale: number })`, `delayRender(label?: string): number`,
  `continueRender(handle: number): void`, `cancelRender(err: unknown): void`, `waitUntilReady(): Promise<void>`
  (resolves when no handle is pending; rejects with the `cancelRender` error, or after 120 s naming the pending labels).
- `remotion.tsx` exports what the scenes and `@remotion/google-fonts` import: `useCurrentFrame`, `useVideoConfig`
  (returns full composition width/height, not scaled), `staticFile(p)` (→ `/public/<p>`), `delayRender`,
  `continueRender`, `cancelRender`, `AbsoluteFill`, `Img` (an `<img>` holding a delayRender until load; error →
  `cancelRender`), `Audio` (renders nothing; the runner muxes the audio), plus any other name the bundle reports as
  missing in Task 4 (add it here, never stub it silently).
- `three.tsx` exports `ThreeCanvas`: R3F `Canvas` with `frameloop="never"`, `gl={{ preserveDrawingBuffer: true }}`,
  `dpr={scale}`, the given width/height/camera/style; registers its R3F `advance` and its `<canvas>` with `state.ts`
  (`getGlCanvas()`, `advanceGl(timestamp)`).
- `frameOrder.ts`: `framesInOrder(): boolean` = `globalThis.__casperakiFramesInOrder === true` (false under Remotion).

- [ ] **Step 1:** Tests in `test/fast-host.test.ts`: `waitUntilReady` resolves at once with no handles; stays pending
  while one handle is open and resolves after `continueRender`; rejects with the `cancelRender` error; rejects after
  the timeout with a message containing the pending label (use fake timers); `continueRender` of an unknown handle
  throws; `framesInOrder()` is false unless the global is `true`.
- [ ] **Step 2:** Run `pnpm vitest run test/fast-host.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement the three host files and `frameOrder.ts`.
- [ ] **Step 4:** Run the test file → PASS; `pnpm typecheck` clean.
- [ ] **Step 5:** Commit (`feat(fast): a frame host standing in for the Remotion runtime`) and push.

### Task 3: Overlays drawn on a canvas

**Files:**
- Create: `src/shared/overlayDraw.ts` (all canvas-2D drawing), `src/shared/OverlayCanvas.tsx`
- Modify: `src/shared/Overlay.tsx`, `src/casting/CastingLyrics.tsx`, `src/casting/CastingVideo.tsx` (flash,
  `LogoReveal`, `EndCard`), `src/dancefloor/AvatarVideo.tsx`
- Test: `test/overlay-draw.test.ts`

**Interfaces:**
- `overlayDraw.ts`: `type OverlayLayer = (ctx: CanvasRenderingContext2D, t: number) => void`;
  `lyricBandLayer(lyrics, layout)`, `logoLayer(layout, logo: CanvasImageSource)`,
  `castingLyricsLayer(lyrics, layout, rapParts)`, `flashLayer(portalSeconds)`, `logoRevealLayer(width, height, logo)`,
  `endCardLayer(from, width, height, logo)`; `drawLayers(ctx, layers: OverlayLayer[], t, scale)` clears, applies
  `ctx.scale(scale, scale)` and draws in order. All timing comes from the existing helpers (`lyricAt`, `flashAt`,
  `endCardStart`, the karaoke ball maths now in `CastingLyrics.tsx` moved here unchanged).
- `OverlayCanvas.tsx`: `<OverlayCanvas layers={...} />` — one absolutely positioned `<canvas>` at composition
  size × scale, redrawn each frame from `useCurrentFrame()`; registers itself with the host (`getOverlayCanvas()`)
  when running under the frame host. Loads the logo SVG and awaits `document.fonts.load` for every font in
  `src/shared/fonts.ts` under `delayRender` before the first draw.
- CSS → canvas: gradients → `createLinearGradient`; `drop-shadow` → `shadowBlur`/`shadowColor`; the logo's CSS mask
  sweep → draw the logo then `globalCompositeOperation = 'source-atop'` for the light; text layout uses
  `measureText` instead of the 0.55 em estimate where the DOM version relied on the browser's wrapping.

- [ ] **Step 1:** Tests with a recording fake context (an object logging each method call and property set):
  `lyricBandLayer` at a time inside "First line" calls `fillText` with `'First line'`, and with nothing at a time with
  no lyric; `castingLyricsLayer` during a rap part draws no ball; `flashLayer` sets `globalAlpha` to
  `flashAt(portal, t)`; `endCardLayer` draws nothing before `from`; `drawLayers` calls `scale(0.5, 0.5)` for
  preview; `overlayFonts()` (exported from `overlayDraw.ts`, the list `OverlayCanvas` awaits) names every family in `fonts.ts`.
- [ ] **Step 2:** Run `pnpm vitest run test/overlay-draw.test.ts` → FAIL.
- [ ] **Step 3:** Implement `overlayDraw.ts` and `OverlayCanvas.tsx`; replace the DOM overlays in both videos with
  one `<OverlayCanvas>` each. Keep `test/shared-overlay.test.ts` passing.
- [ ] **Step 4:** Run `pnpm test` → all PASS; `pnpm typecheck` clean.
- [ ] **Step 5:** In Remotion (still the live path) render the demo casting stills at the eight stage times from the
  spec's Checks (logo reveal, backstage, corridor, stage door, judges, performance with karaoke, verdicts, end card)
  before and after this change (`npx remotion still` with `--frame`), put them side by side in
  `out/overlay-compare/` and show the owner; adjust until they look the same.
- [ ] **Step 6:** Commit (`feat: overlays drawn on a canvas, one implementation for previews and fast renders`) and
  push.

### Task 4: The fast bundle and the page

**Files:**
- Create: `src/compositions.ts`, `src/fast/entry.tsx`, `src/fast/bundle.ts`
- Modify: `src/Root.tsx` (read ids, sizes and durations from `compositions.ts`)
- Test: `test/fast-bundle.test.ts`

**Interfaces:**
- `compositions.ts`: `COMPOSITIONS: Record<string, { component: React.FC<any>; schema: ZodType; width: number;
  height: number; durationInFrames: (props: unknown) => number }>` — the single table `Root.tsx` and the fast entry
  both use (the duration functions move here from `Root.tsx` unchanged).
- `entry.tsx` (runs in the page): reads `window.__casperakiJob = { compositionId, props, scale, firstFrame,
  lastFrame, socketUrl }`, sets `__casperakiFramesInOrder = true`, mounts the composition, then exposes
  `window.__casperaki = { ready: Promise<{ renderer: string }>, renderRange(): Promise<void> }`. `ready` resolves
  after `waitUntilReady()` with the WebGL `UNMASKED_RENDERER_WEBGL`. `renderRange` loops frames in order:
  `setFrame(n)` → `flushSync` re-render → `advanceGl` → draw GL canvas then overlay canvas into a 2D output canvas
  (`willReadFrequently: true`) at composition size × scale → `getImageData` → send the RGBA buffer as one binary
  WebSocket message; awaits the socket's drain (`bufferedAmount` under 64 MB) before the next frame.
- `bundle.ts`: `bundleFast(): Promise<string>` returns a folder holding `index.html` + `fast.js`. esbuild, entry
  `src/fast/entry.tsx`, `alias: { remotion: host/remotion.tsx, '@remotion/three': host/three.tsx }`, `.js` → `.ts/.tsx`
  resolution like `webpack-override.ts`. Cached at `~/.cache/casperaki-video/fast-<hash>/`, hash = sha256 of every
  file under `src/` + `pnpm-lock.yaml`; built into a temp folder and `rename`d into place (atomic; a concurrent build
  that loses the rename race uses the winner's folder).

- [ ] **Step 1:** Tests: `bundleFast()` twice returns the same folder and the second call does not rebuild (mtime
  unchanged); the bundle contains no import of the real `remotion` runtime (grep the output for Remotion's internal
  `Internals` symbol → absent); two concurrent `bundleFast()` calls both resolve to one valid folder;
  `COMPOSITIONS.CastingVideo.durationInFrames(demo props)` = `Math.ceil(demoCastingInput.timeline.durationSeconds * 30)`.
- [ ] **Step 2:** Run `pnpm vitest run test/fast-bundle.test.ts` → FAIL.
- [ ] **Step 3:** Implement `compositions.ts` (and switch `Root.tsx` to it), `entry.tsx`, `bundle.ts`. Add `esbuild`
  as a dependency (it is needed at run time) and `puppeteer-core` (`pnpm add esbuild puppeteer-core`; use
  `npx pnpm@9.15.9` per the git-dep workaround if pnpm 9.0.0 fails).
- [ ] **Step 4:** Run `pnpm test` → PASS; `pnpm studio` still opens and shows the casting demo.
- [ ] **Step 5:** Commit (`feat(fast): one composition table; the fast bundle`) and push.

### Task 5: The runner

**Files:**
- Create: `src/fast/run.ts`, `src/fast/serve.ts`, `src/fast/ffmpeg.ts`
- Test: `test/fast-run.test.ts`, `test/fixtures/fake-ffmpeg.sh`

**Interfaces:**
- `run.ts`: `renderFast(job: FastJob): Promise<void>` with `FastJob = { compositionId: string; props: unknown;
  publicDir: string; scale: number; workers: number; outPath: string; audioPath: string; allowSoftwareGl: boolean;
  onProgress?: (p: number) => void; onTiming?: (stage: string, seconds: number) => void; ffmpegPath?: string }`.
  Size and duration from `COMPOSITIONS`. Splits `[0, durationInFrames)` into `workers` contiguous ranges.
- `serve.ts`: `serveFolders(bundleDir, publicDir): Promise<{ url: string; close(): Promise<void> }>` — `node:http`
  on `127.0.0.1:0`, `/` → bundle, `/public/` → publicDir, 404 for anything else.
- `ffmpeg.ts`: `encodeSegment(opts: { ffmpegPath; width; height; fps; outPath; quality: 'preview' | 'full' }):
  { write(frame: Buffer): Promise<void>; end(): Promise<void> }` →
  `-f rawvideo -pix_fmt rgba -s WxH -r 30 -i pipe:0 -c:v h264_nvenc -preset p5 -tune hq -rc vbr -cq <cq> -b:v 0
  -pix_fmt yuv420p`, `cq` 23 preview / 19 full (tune in Task 7 against the comparison check);
  `muxSegments(opts: { ffmpegPath; segments: string[]; audioPath; seconds: number; outPath })` → concat demuxer,
  `-c:v copy -c:a aac -b:a 320k -t <seconds>`. A non-zero exit rejects with ffmpeg's last 20 stderr lines; stderr
  containing `OpenEncodeSessionEx failed` or `out of memory` rejects with the NVENC message from Review Focus.
- Chrome: `ensureBrowser()` from `@remotion/renderer` gives the executable path; `puppeteer-core` launches it with
  Remotion's flag list (`node_modules/@remotion/renderer/dist/open-browser.js`) plus the GPU flags from Global
  Constraints. One browser, `workers` pages. Each page: set `window.__casperakiJob`, goto the served `index.html`,
  await `ready`, refuse software GL, then `renderRange()`; Node's `ws` server (one per render, `127.0.0.1:0`) routes
  each connection's frames to that worker's encoder in order and counts them.
- Afterwards: every worker's count equals its range length, else reject naming the worker; `muxSegments`; report
  `'load'`, `'frames'`, `'encode'`, `'mux'` via `onTiming`; `onProgress` = frames done / total. On any error: close
  pages, browser, servers, kill encoders, rethrow. (Temp folders belong to the caller, `renderComposition`.)

- [ ] **Step 1:** Tests (GPU-free: `allowSoftwareGl: true`, composition `GlProbe`, 60 frames, `fake-ffmpeg.sh` that
  counts stdin bytes and writes them to the out file): two workers → each segment holds exactly `30 × w × h × 4`
  bytes; a page that throws on frame 10 (job flag `__casperakiFailAt`) rejects with a message naming the worker and
  frame 10, and afterwards no `chrome-headless-shell` or fake-ffmpeg child of this process is alive; the fake ffmpeg
  printing `OpenEncodeSessionEx failed` rejects with the NVENC message; `allowSoftwareGl: false` on a software
  renderer rejects with `/draws in software/`; two `renderFast` calls at once both succeed into different files;
  with the real ffmpeg (`h264_nvenc` skipped via `it.skipIf` when `ffmpeg -encoders` lacks it): the output's frame
  count (`ffprobe -count_frames`) = 60 and its audio duration ≤ 2.0 s.
- [ ] **Step 2:** Run `pnpm vitest run test/fast-run.test.ts` → FAIL.
- [ ] **Step 3:** Implement `serve.ts`, `ffmpeg.ts`, `run.ts`.
- [ ] **Step 4:** Run the test file (with the brain.env GPU vars exported) → PASS.
- [ ] **Step 5:** Commit (`feat(fast): the runner — workers, frames over a socket, NVENC segments, mux`) and push.

### Task 6: Hair and cloth springs stepped in order

**Files:**
- Modify: `src/dancefloor/springs.ts`, `src/dancefloor/AvatarVideo.tsx:102`
- Test: `test/springs.test.ts`

**Interfaces:**
- `springs.ts`: `springsAt(body: SpringBody, poseAt: (time: number) => void, t: number, fps: number, last:
  WeakMap<SpringBody, number>): void` — if `framesInOrder()` and `last.get(body)` is within 1e-6 of `t - 1 / fps`,
  `poseAt(t)` then `body.update(1 / fps)`; otherwise `settleSprings(body, poseAt, t)`; then `last.set(body, t)`.
- `AvatarVideo.tsx`: one `useMemo(() => new WeakMap(), [])` per video; line 102 calls `springsAt` instead of
  `settleSprings`. (The casting video steps its springs `update(1 / 30)` per frame already — in order now, so it needs
  no change.)

- [ ] **Step 1:** Tests with a fake body counting `update` calls: with frames in order, frame 0 → 31 updates (full
  settle), frame 1 → 1 update, a jump to frame 5 → 31 updates; with `framesInOrder()` false every frame → 31 updates.
- [ ] **Step 2:** Run `pnpm vitest run test/springs.test.ts` → FAIL.
- [ ] **Step 3:** Implement `springsAt` and switch the caller.
- [ ] **Step 4:** Run `pnpm test` → PASS.
- [ ] **Step 5:** Commit (`perf(avatar video): step the springs once per frame when frames come in order`) and push.

### Task 7: Switch over, compare, measure

**Files:**
- Modify: `src/render.ts` (`renderComposition` calls `renderFast`; `concurrency` → `workers`, default 3; drop
  `renderMedia`/`selectComposition` from the two video paths; `AvatarStill` stays on Remotion)
- Create: `scripts/compare-frames.mjs`
- Modify: `README.md` ("3D rendering": the fast runner, NVENC, workers)
- Test: `test/render-options.test.ts`

**Interfaces:**
- `checkOptions` keeps its validation; its default becomes `3` (replace with the number Step 4 finds best).
- `scripts/compare-frames.mjs`: renders the demo casting through Remotion (`renderStill`) and through `renderFast`
  at the eight stage times, writes pairs to `out/compare/`, and prints ffmpeg PSNR per pair (`-lavfi psnr`).

- [ ] **Step 1:** Test: `renderAvatarVideo` / `renderCastingVideo` with `concurrency: 0` still reject with the same
  messages; the default worker count is reported via `onTiming('workers', n)`. Run → FAIL; implement; run → PASS.
- [ ] **Step 2:** `node scripts/compare-frames.mjs` (GPU env). Every pair ≥ 30 dB PSNR; show the owner the pairs
  side by side and fix anything that looks different.
- [ ] **Step 3:** `node scripts/bench-render.mjs` for the four Task 1 cases with workers 1, 2, 3, 4; set the default
  to the fastest; record the results under "Result" at the end of this plan.
- [ ] **Step 4:** Every case ≥ 5× faster than its baseline (whole call). If not, the `stages` show where the time
  goes: fix that (e.g. shared asset loading, fewer workers) before going on — the target does not move.
- [ ] **Step 5:** Commit (`feat: casting and avatar videos render through the fast runner`) and push.

### Task 8: Ship

**Files:**
- Modify: `~/apps/casperaki/apps/brain/package.json` (the `@casperaki/video` git hash), `pnpm-lock.yaml`
- Modify: memory `casting-mode.md` + Agent Notes topic page for the video pipeline

- [ ] **Step 1:** Bump the dep to the Task 7 commit (`npx pnpm@9.15.9 install --no-frozen-lockfile` with
  `GIT_CONFIG` url rewrite `git@github.com:`→`https://github.com/`, per the console-video note); run
  `pnpm -C apps/brain vitest run test/video.spec.ts test/casting-video.spec.ts` → PASS.
- [ ] **Step 2:** Commit only those paths (`git commit -- apps/brain/package.json pnpm-lock.yaml`), push, deploy with
  `deploy.sh`.
- [ ] **Step 3:** Live: render one casting video from the app; confirm the brain log shows the fast stages and the
  MP4 plays with sound; tell the owner the time before/after.
- [ ] **Step 4:** Update the memory and the Agent Notes page (what changed, numbers, open points).

## Baseline

Remotion renderer on the RTX (GPU, GALLIUM_DRIVER=d3d12), `node scripts/bench-render.mjs`, 2026-11-29. The casting is the demo with a 5 s longer backstage (37 s), the avatar is bars 4 to 14 of the demo (19 s); both landscape.

```json
{"video":"casting","quality":"preview","totalSeconds":92.28,"stages":{"stage":0.18,"bundle":2.11,"frames":88.57}}
{"video":"casting","quality":"full","totalSeconds":96.28,"stages":{"stage":0.2,"bundle":1.99,"frames":92.69}}
{"video":"avatar","quality":"preview","totalSeconds":28.1,"stages":{"stage":0.05,"bundle":2.06,"frames":25.31}}
{"video":"avatar","quality":"full","totalSeconds":28.3,"stages":{"stage":0.05,"bundle":1.9,"frames":25.71}}
```

## Result

Measured 2026-11-29 on datigator (RTX PRO 6000 Blackwell via WSL d3d12), `node scripts/bench-render.mjs`, the same
inputs as the baseline (padded demo casting 37 s, avatar bars 4–14, 19 s, landscape), branch `feat/fast-renderer`
at 3f9c2b3. Caveat: during every fast run another session's headless Chrome (a "Sheet Music" WebGL page on port
9333) kept its GPU process at about 470 % CPU and shared the GPU; the baseline was measured without it.

Default workers: **3** (sum of the four cases: 2 workers 139.2 s, 3 workers 133.4 s, 4 workers 144.0 s).

| Case | Remotion (baseline) | Fast, 3 workers | Speed-up | 5× target | Met |
|---|---|---|---|---|---|
| casting preview | 92.28 s | 42.53 s (load 10.35, frames 29.04) | 2.17× | ≤ 18.5 s | no |
| casting full | 96.28 s | 60.33 s (load 10.16, frames 46.63) | 1.60× | ≤ 19.3 s | no |
| avatar preview | 28.10 s | 12.17 s (load 3.07, frames 7.60) | 2.31× | ≤ 5.6 s | no |
| avatar full | 28.30 s | 18.36 s (load 2.98, frames 13.71) | 1.54× | ≤ 5.7 s | no |

Worker sweep (total s; casting preview / casting full / avatar preview / avatar full): 1 worker (before the scene
fixes) 87.9 / 101.7 / 14.1 / 19.3; 2 workers 48.2 / 63.5 / 11.3 / 16.2; 3 workers 42.5 / 60.3 / 12.2 / 18.4;
4 workers 42.3 / 65.3 / 14.7 / 21.7; 6 workers (before the scene fixes) 47.1 / 70.0 / 18.3 / 23.4.

Where the time goes now (one worker, casting, per frame): on stage the scene update (React render of the cast:
posing and updating the 15 audience members, their 15 copies and the performers, each audience member 6–8 VRM parts
with a full skeleton each) about 27 ms, three's render about 31 ms (matrix updates and skinning matrices for about
60,000 objects, mostly audience bones); off stage 5 + 4 ms. Load is 8–11 s per worker (avatar building with
hidden-face culling, shader compiles, texture uploads), done by every worker. With more workers the shared GPU path
(WSL d3d12) saturates: at 6 workers the readback wait rises from 5 to 50–90 ms a frame. The 5× target is not reached;
what it would take: one shared skeleton per avatar instead of one per part (the audience is ~70 % of all scene
objects), loading the avatars once and sharing them between workers, and a GPU path without the WSL translation.

Same-frame comparison (Remotion vs fast, full quality, `scripts/compare-frames.mjs`, images in
`casperaki-video/out/compare/`): PSNR 33.5–46.6 dB on all 18 pairs (8 casting stages landscape and portrait, 2 avatar
frames); visually the same (overlays, layout, light, colours, camera, who is where); the only visible differences
are hair and cloth spring positions, expected.

After the fix round (e35f55d: page files through the DevTools pipe, no local HTTP server): casting preview 45.6 s
(2.0×, runs vary ±3 s); comparison PSNR 29.5–44.8 dB, casting judges the only pair under 30 dB (audience hair and
cloth springs only; side by side the same). Owner ruling 2026-11-29: ship the 2× renderer now, then keep going
(shared audience skeleton with natural per-seat clapping, avatars loaded once).
