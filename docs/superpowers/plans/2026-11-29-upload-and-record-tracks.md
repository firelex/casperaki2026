# Upload and Record Tracks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Users upload or record their own audio tracks into a song. They pick the group bus the track plays through
and where it starts, nudge it left and right, and drag tracks to reorder them. A vocal gets its notes transcribed.

**Architecture:**
- **Song data:** an uploaded track is one `user-audio` AI artifact attached with a new `track` scope (its name, its
  group bus and its `startSec`). The audio is stored once as `<sha256>.ogg` in the takes directory.
- **Engine:** engine-adapter lowers each artifact to an `audioClips` lane whose clip has an absolute `startSec` (the
  Resolver gains that field; the mixer already skips frames before 0 s). The lane plays as a representative low-level
  type of the chosen group, so it uses that bus and its sends.
- **Edits:** nudge, reorder (`song.trackOrder`) and delete are `/api/tracks/edit` ops.
- **Vocals:** a vocal is transcribed by a `transcribeTrack` background task through the hum service. Its notes stay
  on the artifact in seconds from the clip's start.

**Tech Stack:** zod song schema (packages/song-schema), C++ WASM/native engine (apps/web/wasm/engine, ctest),
engine-adapter and arrangement (vitest), brain (Express, ffmpeg, task system), web (React, vitest).

**Spec:** docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md

## Global Constraints

- No fallbacks: unknown group, missing take file, unknown track and taken name all throw with a clear message.
- Levels:
  - Uploads are levelled to -24 LUFS (`ACE_LAYER_LUFS`).
  - The `vocals` group is levelled to -16.8 LUFS (`LEAD_TAKE_LUFS`).
- Upload limits: 100 MB and 10 minutes, any format ffmpeg decodes; stored as Ogg Vorbis q6.
- Tempo: a `user-audio` artifact is fresh only while `song.bpm` equals the tempo it was added at. Stale ones are drawn
  greyed and left out of playback and render.
- Groups: `fx, kicks, drums, percussion, bass, keys, synths, leadSynths, acousticGuitars, electricGuitars, orchestral,
  vocals` (mix-config.json's group buses).
- Snapping:
  - Nudging snaps to sixteenths at the song's tempo; Shift moves freely.
  - Recording count-in is one bar. Count-in and click are separate checkboxes, both off by default.
- Dragging a track header only reorders; it never changes routing.
- Vocals: a vocals-group track's name defaults to "Vocal N" (the lowest N ≥ 2 not taken). The lead "Vocal" is never
  changed. Its notes are never played by the vocal piano.
- Deploying and committing:
  - Deploy only with `deploy/datigator/deploy.sh`, never a local vite build.
  - Commit with explicit paths (`git commit -- <paths>`) and push after each task.
  - Run `pnpm -C packages/<pkg> build` after changing song-schema, arrangement or engine-adapter source; downstream
    tests read `dist/`.

## Review Focus

1. A clip nudged to start before the song (negative `startSec`) must play its later part from 0 s, not shift or crash.
   This is pinned in Task 2 (`clip with negative startSec plays from its offset`).
2. A song with an uploaded track must keep working in every path that walks `aiArtifacts` and assumes segment scope:
   `isTakeFresh` throws on other scopes, and the casting video and the vocals credit must skip `track` scope. This is
   pinned in Task 1 (`isTakeFresh callers skip track scope`) and Task 3.
3. A track name already taken (an instrument, an ACE layer, Rap, another upload) must be refused, not merged into
   another track's clips. This is pinned in Task 4 (`addUserAudioTrack refuses a taken name`).
4. `trackOrder` naming tracks that no longer exist (deleted, renamed) must be ignored, and new tracks not in it must
   keep their name ranking. This is pinned in Task 7 (`trackOrder ignores unknown names and ranks unlisted tracks`).
5. A recording's lead-in (count-in, the time before the song reaches the start) must not end up in the clip. This is
   pinned in Task 8 (`trimLeadIn drops samples before the song start`).

---

### Task 1: Song data for user audio

**Files:**
- Modify: `packages/song-schema/src/schemas/ai-artifact.ts`
- Modify: `packages/song-schema/src/schemas/song.ts`
- Create: `packages/song-schema/src/user-audio.ts`, exported from `packages/song-schema/src/index.ts`
- Modify: `packages/song-schema/src/adapters/legacy-brain.ts` and `legacy-engine.ts`, only if they reject or drop the
  new fields (keep `trackOrder` and the new scope round-tripping)
- Test: `packages/song-schema/test/user-audio.spec.ts`

**Interfaces:**
- Produces:
  - `AIArtifactKindSchema` gains `'user-audio'`.
  - `AIArtifactAttachmentSchema` gains `{ scope: 'track', instrument: string, group: UserAudioGroup, startSec: number }`
    (`startSec` finite, may be negative).
  - `AIArtifactSchema` gains `transcription?: { onsetSec: number; offsetSec: number; midi: number }[]`, allowed only
    when `kind === 'user-audio'` (refine).
  - `SongSchema` gains `trackOrder?: string[]`.
  - `user-audio.ts` exports:
    - `USER_AUDIO_KIND = 'user-audio'`
    - `USER_AUDIO_GROUPS` (the 12 groups in Global Constraints, in that order) and `type UserAudioGroup`
    - `USER_AUDIO_GROUP_TYPES: Record<UserAudioGroup, string>`, a representative low-level type per group (a type
      mix-config.json's `typeToFxGroup` maps to that group; `vocals → 'vocalsLaSinger'`)
    - `userAudioFingerprint(song: Song): string`, the sha256 of `bpm:<song.bpm>`
    - `isUserAudioFresh(song: Song, a: AIArtifact): boolean`, which throws unless it is a track-scoped `user-audio`
      artifact with `conditioning.hashes[0]`
    - `userAudioTracks(song: Song): AIArtifact[]`, the track-scoped `user-audio` artifacts in song order

- [ ] **Step 1: Write the failing tests**, in `user-audio.spec.ts`:
  - `parses a track-scoped user-audio artifact`: round-trip through `parseSong`, including `startSec: -0.5` and a
    `transcription`.
  - `rejects transcription on other kinds`: `parseSong` throws.
  - `rejects an unknown group`: `group: 'strings'` throws.
  - `fresh until the tempo changes`: `isUserAudioFresh` is true at the same bpm and false after `bpm + 1`.
  - `every group's type routes to that group`: read `/home/roli79/apps/casperaki_engine/config/mix-config.json` via
    the existing mix-config fixture path used by other specs, and assert `typeToFxGroup[USER_AUDIO_GROUP_TYPES[g]] === g`
    for every group.
  - `isTakeFresh callers skip track scope`: `isTakeFresh` still throws for a track-scoped artifact. This documents the
    guard callers rely on.
  - `trackOrder round-trips`.
- [ ] **Step 2: Run the tests**
  - Run: `pnpm -C packages/song-schema test -- user-audio`
  - Expected: FAIL (the module is missing).
- [ ] **Step 3: Implement** the schema changes and `user-audio.ts`.
- [ ] **Step 4: Run the tests**
  - Run: `pnpm -C packages/song-schema test && pnpm -C packages/song-schema build`
  - Expected: all PASS.
- [ ] **Step 5: Commit** `feat(song-schema): user-audio tracks and trackOrder`.

### Task 2: Engine clips at an absolute start

**Files:**
- Modify: `apps/web/wasm/engine/src/Resolver.h` (`resolveAudioClips`)
- Test: `apps/web/wasm/engine/test/audio_clips_test.cpp`

**Interfaces:**
- Produces: in an `audioClips` clip, `startSec` (number) may replace `segment`. When present, `c.startSec = startSec`
  and `c.endSec = startSec + durationSec`, and `c.name` is `"user"`. When both or neither are given, it throws
  `"Resolver: audioClips '<name>' clip needs exactly one of segment or startSec"`.

- [ ] **Step 1: Write the failing tests** in `audio_clips_test.cpp`:
  - `clip at absolute startSec`: a 2 s sine clip at `startSec: 1.0` is silent before 1.0 s and sounding at 1.5 s.
  - `clip with negative startSec plays from its offset`: a clip at `-1.0` sounds at 0.5 s and is silent after 1.0 s.
  - `clip with segment and startSec throws`.
- [ ] **Step 2: Run the tests**
  - Run: `cmake --build apps/web/wasm/engine/build --target audio_clips_test && ctest --test-dir apps/web/wasm/engine/build -R audio_clips`
  - Expected: FAIL.
- [ ] **Step 3: Implement** in `resolveAudioClips`. The mixer's `addClipBlock` already skips frames below 0 and reads
  from `i - c.start`, so no mixer change is needed.
- [ ] **Step 4: Run the tests**
  - Run: `ctest --test-dir apps/web/wasm/engine/build`
  - Expected: all PASS.
- [ ] **Step 5:** Rebuild the WASM with `apps/web/wasm/engine/build-wasm.sh`, and build the native `casperaki_render`
  the way the README says. Commit `feat(engine): audio clips at an absolute start`.

### Task 3: engine-adapter lanes for user audio

**Files:**
- Modify: `packages/engine-adapter/src/audio-clips.ts`
- Modify: `packages/engine-adapter/src/index.ts:1584-1587` (one more loop after the vocal clips)
- Modify:
  - `apps/brain/src/casting/video.ts:105`
  - `apps/web/src/export/vocalsCredit.ts`
  - any other `aiArtifacts` walker that calls `isTakeFresh` or reads `attachedTo.segment` without checking scope
  
  Find them with `grep -rn "aiArtifacts" packages/*/src apps/*/src`.
- Test: `packages/engine-adapter/test/audio-clips.spec.ts`

**Interfaces:**
- Consumes: Task 1 (`userAudioTracks`, `isUserAudioFresh`, `USER_AUDIO_GROUP_TYPES`).
- Produces: `buildUserAudioInsts(song: Song, o: { vocalTakesDir: string | undefined; firstId: number; firstFilenameIndex: number }): { filename: string; json: Record<string, unknown> }[]`.
  - It builds one `audioClips` instrument per fresh, unmuted `user-audio` artifact:
    `{ name: instrument, type: 'audioClips', lowLevelType: USER_AUDIO_GROUP_TYPES[group], clips: [{ startSec, key: 'take-<sha>.ogg', sourcePath, durationSec }] }`.
  - There are no `fxSends`, so the group's standard sends apply.

- [ ] **Step 1: Write the failing tests**:
  - `user audio becomes one lane on its group's type`
  - `a stale user track is left out` (bpm changed)
  - `a muted user track is left out`
  - `user audio with no takes dir throws`
  - `buildVocalClipsInsts ignores track-scoped artifacts`
- [ ] **Step 2: Run the tests**
  - Run: `pnpm -C packages/engine-adapter test -- audio-clips`
  - Expected: FAIL.
- [ ] **Step 3: Implement**, and add scope guards in the walkers found by the grep.
- [ ] **Step 4: Run the tests**
  - Run: `pnpm -C packages/engine-adapter test && pnpm -C packages/engine-adapter build`
  - Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine-adapter): user audio lanes`.

### Task 4: Song edits for user tracks

**Files:**
- Create: `packages/arrangement/src/edits/user-audio.ts`, exported from the package index
- Modify: `apps/brain/src/routes/tracks.ts` (`VocalEditSchema` union, the handler, the header comment's op list)
- Modify: `apps/web/src/api/tracks.ts` (the op union)
- Test: `packages/arrangement/test/user-audio.spec.ts`; `apps/brain/test/tracks.spec.ts` gets one route case

**Interfaces:**
- Consumes: Task 1.
- Produces (each returns a new Song and throws on an unknown track):
  - `addUserAudioTrack(song, t: { track: string; group: UserAudioGroup; startSec: number; sha256: string; durationSeconds: number; lufs: number; after?: string }): Song`
    - It adds the artifact with id `user-audio:<track>:<sha8>`, `output.uri: 'vocal-take:<sha>.ogg'` and
      `conditioning.hashes: [userAudioFingerprint(song)]`.
    - With `after`, it writes `trackOrder` (the current displayed order passed by the web, see Task 7) with the new
      track inserted right after `after`.
    - It throws `a track named "<track>" already exists` when any track (instrument definitions, `trackNames`-style
      ACE, Rap and upload names) has the name.
  - `moveUserAudio(song, track: string, startSec: number): Song`
  - `deleteUserAudioTrack(song, track: string): Song`, which also removes it from `trackOrder`
  - `setTrackOrder(song, order: string[]): Song`
  - `setUserAudioNotes(song, track: string, notes: { onsetSec: number; offsetSec: number; midi: number }[]): Song`
  - The edit ops are:
    - `{ kind: 'addUserAudio', ... }`
    - `{ kind: 'moveUserAudio', track, startSec }`
    - `{ kind: 'deleteUserAudio', track }`
    - `{ kind: 'setTrackOrder', order }`
    - `{ kind: 'setUserAudioNotes', track, notes }`
- `addUserAudio` carries `order?: string[]` (the displayed order) with `after`.

- [ ] **Step 1: Write the failing tests**:
  - `addUserAudioTrack adds a fresh track-scoped artifact`
  - `addUserAudioTrack refuses a taken name` (try "Vocal", an ACE layer name and a second upload)
  - `addUserAudioTrack places it after the clicked track`
  - `moveUserAudio keeps everything but startSec`
  - `deleteUserAudioTrack removes artifact and order entry`
  - `setUserAudioNotes refuses a non-vocals track` (only the `vocals` group has notes)
  - The brain route case `POST /api/tracks/edit moveUserAudio`.
- [ ] **Step 2: Run the tests**
  - Run: `pnpm -C packages/arrangement test -- user-audio`
  - Expected: FAIL.
- [ ] **Step 3: Implement**, then wire the ops in `tracks.ts` (return `{ song, track }`).
- [ ] **Step 4: Run the tests**
  - Run: `pnpm -C packages/arrangement test -- user-audio && pnpm -C packages/arrangement build && pnpm -C apps/brain test -- tracks`
  - Expected: PASS.
- [ ] **Step 5: Commit** `feat: song edits for uploaded tracks`.

### Task 5: Brain upload route

**Files:**
- Create: `apps/brain/src/routes/uploads.ts`, mounted in `apps/brain/src/bootstrap.ts` next to `createTracksRouter`
  with `{ takesDir: config.vocalTakesDir, ffmpegBin: config.ffmpegBin }` (it throws at startup without a takes dir)
- Test: `apps/brain/test/uploads.spec.ts`

**Interfaces:**
- Produces: `POST /api/uploads/track?group=<UserAudioGroup>`, with the raw body being the file (`express.raw`, limit
  `100mb`). The answer is `{ sha256, durationSeconds, lufs }`.
  - It decodes with ffmpeg and measures with `integratedLoudnessOf` (`apps/brain/src/audio/loudness.ts`).
  - It applies the gain to -24 LUFS, or -16.8 for `vocals`, and encodes `libvorbis -q:a 6` to
    `<takesDir>/<sha256>.ogg`. The sha256 is of the encoded file.
  - It answers 400 when the group is unknown, the file is longer than 600 s, or ffmpeg can't decode it (the message
    names the reason). It answers 413 above 100 MB.

- [ ] **Step 1: Write the failing tests** (with the real ffmpeg, as other brain specs use it):
  - `stores a levelled ogg and answers its sha`, using a generated 3 s sine WAV; the stored file is measured at
    -24 ± 0.5 LUFS.
  - `vocals are levelled to -16.8`
  - `refuses an unknown group`
  - `refuses audio over 10 minutes` (use ffmpeg's `anullsrc` for 601 s)
  - `refuses a file ffmpeg cannot read`
- [ ] **Step 2: Run the tests**
  - Run: `pnpm -C apps/brain test -- uploads`
  - Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests**
  - Run: `pnpm -C apps/brain test -- uploads`
  - Expected: PASS.
- [ ] **Step 5: Commit** `feat(brain): upload a track's audio`.

### Task 6: transcribeTrack task

**Files:**
- Create: `apps/brain/src/sing/transcribeTrackTask.ts`
- Modify:
  - `apps/brain/src/store.ts` (`TaskKind`, `TASK_KINDS`)
  - `apps/brain/src/tasks/tasks.ts` (start, run, result, as `transcribe` is wired)
  - `apps/brain/src/routes/tasks.ts` (`POST /api/tasks { kind: 'transcribeTrack', songId, song, track }`)
  - `apps/web/src/api/tasks.ts` (`startTranscribeTrack`)
  - `apps/web/src/state/tasks.tsx` (result → `{ kind: 'setUserAudioNotes', track, notes }`)
- Test: `apps/brain/test/transcribe-track-task.spec.ts`

**Interfaces:**
- Consumes: Task 1 and Task 4 (`setUserAudioNotes`).
- Produces: `runTranscribeTrack(ctx): Promise<{ track: string; notes: { onsetSec: number; offsetSec: number; midi: number }[] }>`.
  - It reads `<takesDir>/<sha>.ogg` for the track's artifact, decodes it to WAV and posts it to the hum service
    `/transcribe` with `mode=free` if the service has it, else `mode=click`, `bpm`, `firstBeatSec=0`. Check
    `apps/models/services/hum` for the modes.
  - It snaps the midi to the key with `snapToKey` (`transcribeTask.ts`) and drops notes shorter than 0.05 s.
  - It throws `No notes were heard in <track>.` when none are left.
  - Steps: `recording`, `hum`. It is only started for `vocals`-group tracks.

- [ ] **Step 1: Write the failing tests** with a stubbed hum service, as `transcribe-task.spec.ts` stubs it:
  - `sends the take to the hum service and returns key-snapped notes`
  - `throws when no notes are heard`
  - `refuses a track not in the vocals group`
- [ ] **Step 2: Run the tests**
  - Run: `pnpm -C apps/brain test -- transcribe-track`
  - Expected: FAIL.
- [ ] **Step 3: Implement and wire the task kind.**
- [ ] **Step 4: Run the tests**
  - Run: `pnpm -C apps/brain test -- transcribe-track tasks`
  - Expected: PASS.
- [ ] **Step 5: Commit** `feat(brain): transcribe an uploaded vocal`.

### Task 7: Track model: uploaded tracks, notes and order

**Files:**
- Modify: `apps/web/src/editor/sequencerModel.ts`
- Modify: `apps/web/src/editor/audioOnlyTracks.ts`
- Modify: `apps/web/src/editor/sequencer/Mixer.tsx`: export `busLabel`; strips follow `model.tracks` order within
  each group
- Test: `apps/web/src/editor/sequencerModel.test.ts` (or the existing model spec)

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `SeqTrack` gains `userAudio?: { group: UserAudioGroup; startSec: number; durationSec: number; stale: boolean }`.
  - Its single `SeqClip` has `section` set to the index of the section holding the clip's start (0 when it is before
    the song), `startBar = startSec / secPerBar` and `bars = durationSec / secPerBar`. Both may be fractional, and the
    clip is clipped to `[0, totalBars]` for drawing.
  - A vocals track's notes come from its transcription: `start = (startSec + onsetSec) / secPerBeat`, rounded to
    sixteenths, and `length` at least a sixteenth.
  - `orderTracks(tracks: SeqTrack[], trackOrder: readonly string[] | undefined): SeqTrack[]` puts the listed names
    first in their order, skips names it doesn't know, and puts the rest after them by `trackRank`.

- [ ] **Step 1: Write the failing tests**:
  - `user audio track has one clip at its start`
  - `stale user audio is marked`
  - `vocal transcription becomes notes`
  - `trackOrder ignores unknown names and ranks unlisted tracks`
- [ ] **Step 2: Run the tests**
  - Run: `pnpm -C apps/web test -- sequencerModel`
  - Expected: FAIL.
- [ ] **Step 3: Implement**, and use `orderTracks` in `buildSequencerModel`.
- [ ] **Step 4: Run the tests**
  - Run: `pnpm -C apps/web test -- sequencerModel`
  - Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): uploaded tracks in the track model`.

### Task 8: Upload and record dialog

**Files:**
- Create:
  - `apps/web/src/audio/recorder.ts`: the worklet recorder, `encodeWav` and `click` moved from `HumSongPage.tsx`
    (which then imports them), plus `trimLeadIn`
  - `apps/web/src/editor/sequencer/UserTrackDialog.tsx`
- Modify:
  - `apps/web/src/editor/TimelineView.tsx`: `TrackMenu` gains "Upload track…" and "Record track…" (default group =
    the clicked track's bus, `after` = the clicked track); `AddTrackMenu` gains the same two (no default group, added
    last)
  - `apps/web/src/api/tracks.ts`: `uploadTrackAudio(file: Blob, group): Promise<{ sha256; durationSeconds; lufs }>`
- Test: `apps/web/src/audio/recorder.test.ts`, `apps/web/src/editor/sequencer/UserTrackDialog.test.tsx`

**Interfaces:**
- Consumes: Tasks 4, 5 and 6, and `busLabel` from Task 7.
- Produces:
  - `trimLeadIn(chunks: Float32Array[], sampleRate: number, firstSampleAt: number, songStartAt: number): Float32Array[]`
    drops the samples recorded before the song reached the chosen start (the AudioContext times).
  - `defaultUserTrackName(kind: 'upload' | 'record', group, fileName: string | undefined, taken: string[]): string`
    returns the file name without its extension, or "Recording N", or "Vocal N" for vocals (the lowest free N, from 1,
    or from 2 for Vocal).
  - The dialog has these fields: Group (select, `busLabel`), Start (section select, the first section by default),
    Name (text, refused when taken), and for recording "Count-in (one bar)" and "Click" checkboxes, both unticked.
  - Recording:
    - If the count-in is ticked, it clicks one bar and then calls `livePlayer.seek(start)` and `play`.
    - The click keeps going while recording if it is ticked.
    - Stop ends playback, trims the lead-in, encodes WAV and uploads.
  - On upload, the web runs edit `addUserAudio` with `startSec` = the section's start in seconds; for vocals it then
    calls `startTranscribeTrack`.
  - Errors show in the dialog (the HTTP message).

- [ ] **Step 1: Write the failing tests**:
  - `trimLeadIn drops samples before the song start` (a chunk boundary in the middle)
  - `defaultUserTrackName numbers recordings and vocals`
  - `dialog refuses a taken name`
  - `count-in and click start unticked`
- [ ] **Step 2: Run the tests**
  - Run: `pnpm -C apps/web test -- recorder UserTrackDialog`
  - Expected: FAIL.
- [ ] **Step 3: Implement**, including the move into `recorder.ts`. HumSongPage's behaviour stays the same.
- [ ] **Step 4: Run the tests**
  - Run: `pnpm -C apps/web test -- recorder UserTrackDialog HumSong`
  - Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): upload and record tracks`.

### Task 9: Nudge, reorder, delete

**Files:**
- Create: `apps/web/src/editor/sequencer/dragging.ts` (pure helpers)
- Modify:
  - `apps/web/src/editor/TimelineView.tsx`:
    - A pointer drag on a user-audio clip moves it and runs `moveUserAudio` on release, without starting a range
      drag.
    - A pointer drag on a track header reorders and runs `setTrackOrder` on drop, with the full displayed order.
    - `TrackMenu` gains "Delete track" for user-audio tracks.
  - `TrackCanvas.tsx`: draws a user-audio clip's peaks from its start, if `TrackCanvas` places clips by section.
- Test: `apps/web/src/editor/sequencer/dragging.test.ts`

**Interfaces:**
- Consumes: Tasks 4 and 7.
- Produces:
  - `nudgedStart(startSec: number, dxPx: number, pxPerBar: number, secPerBar: number, free: boolean): number` snaps
    the result to sixteenths unless `free`.
  - `reordered(order: readonly string[], from: string, toIndex: number): string[]`.

- [ ] **Step 1: Write the failing tests**:
  - `nudgedStart snaps to sixteenths`
  - `nudgedStart moves freely with shift`
  - `nudgedStart can go below zero`
  - `reordered moves one track`
- [ ] **Step 2: Run the tests**
  - Run: `pnpm -C apps/web test -- dragging`
  - Expected: FAIL.
- [ ] **Step 3: Implement** the helpers and the pointer handling.
- [ ] **Step 4: Run the tests**
  - Run: `pnpm -C apps/web test`
  - Expected: PASS (full web suite).
- [ ] **Step 5: Commit** `feat(web): nudge, reorder and delete uploaded tracks`.

### Task 10: Ship

- [ ] **Step 1:** Run the full suites once:
  - `pnpm -C packages/song-schema test`
  - `pnpm -C packages/engine-adapter test`
  - `pnpm -C packages/arrangement test` (4-6 min)
  - `pnpm -C apps/brain test`
  - `pnpm -C apps/web test`
  - `ctest --test-dir apps/web/wasm/engine/build`
  
  Expected: all PASS.
- [ ] **Step 2:** Run `deploy/datigator/deploy.sh`. Expected: "deployed in N s". Don't deploy while one of the
  owner's tasks is running.
- [ ] **Step 3:** Smoke test on casperaki.com: upload a short WAV to Electric guitars at the chorus, nudge it, drag
  it above Bass, and play it. It is heard on the guitar bus in the Pro mixer.
- [ ] **Step 4:** Update the memory: a new `user-audio-tracks.md` and a line in MEMORY.md.
