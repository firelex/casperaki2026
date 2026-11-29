# Music Video Part 1 (Shot List, DeepSeek Writer, Casper Pop Chorus) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a shot-by-shot storyboard format written by DeepSeek, filmed by a virtual cinematographer on a new neon set
with a phone prop, proven by rendering the first Casper Pop chorus.

**Architecture:**
- **Engine** (`casperaki-video`): it learns a shot list as an alternative to the per-section storyboard, through a
  separate code path (`src/film/`). The storyboard path stays untouched.
- **Brain** (`casperaki`): it gains a DeepSeek writer (treatment, then shots per chorus), a `writeShotList` task, and
  a `musicVideo` render task. The render task measures levels itself and renders a bar span.

**Tech Stack:** TypeScript, zod 4 (engine) / zod 3 (brain), Remotion + three.js + @react-three/fiber, vitest, express,
better-sqlite3, DeepSeek through the brain's `ChatModel`.

**Spec:** `docs/superpowers/specs/2026-11-29-music-video-shot-list-design.md`

## Global Constraints

- **No fallbacks** (owner's standing rule). Anything missing or invalid throws with a message naming the shot,
  section, role or file. No silent defaults, and no repair of model answers.
- **Purity:** everything visible is a pure function of song time `t`, so out-of-order parallel frames agree.
- **The storyboard path stays untouched:** `src/dancefloor/camera.ts`, `planShots`, `sectionPlans` and their tests are
  not modified. A video input carries `storyboard` or `shots`, never both.
- **Roles:** shot lists name `"singer" | "dancer1" | "dancer2" | "dancer3" | "dancer4"`, never avatar ids.
- **Marks:** `"front" | "left" | "right" | "backLeft" | "backRight"`, one person per mark per shot.
- **Actions:** `"sing" | "dance" | "phone" | "singPhone" | "idle"`.
- **Framings:** `"closeFace" | "closeHands" | "medium" | "wide" | "low" | "high" | "overShoulder"`.
- **Moves:** `"still" | "pushIn" | "pullOut" | "orbit" | "drift"`.
- **Phone event kinds:** `"send" | "receive" | "typing" | "stopTyping" | "blockPress" | "unblock"`.
- **Times in shot lists:** `{ bar, beat }`.
  - `bar` is 0-based from the song's first bar.
  - `beat` is in `[0, beatsPerBar)` and may be fractional.
  - Seconds = `firstBeatSeconds + (bar * beatsPerBar + beat) * 60 / bpm`.
- **What a shot-list video draws:** no lyric band and no logo (`Overlay` only on storyboard videos).
- **Renders:** landscape only in this part. GPU via `GALLIUM_DRIVER=d3d12`, `LD_LIBRARY_PATH=/usr/lib/wsl/lib`, as in
  the casting video.
- **Prompts:** plain English. Spell out every term and assume no knowledge of Casperaki.
- **Repos:**
  - The engine is `~/apps/casperaki-video`, run as `npx vitest run test/<file>`.
  - The brain is `~/apps/casperaki/apps/brain`, run as `pnpm exec vitest run test/<file>`.
  - Commit with explicit paths, push from datigator, and bump the brain's `@casperaki/video` git pin to the engine
    commit before brain tasks use new engine exports.

## Review Focus

1. **A song with no Sing take** (no singer avatar) asks for a shot-list render. It must fail at once:
   "the song has no sung lead take: Sing it first". Covered in Task 9.
2. **DeepSeek answers with a cut off the grid**, for example `beat: 1.37`, or a shot crossing the section's end.
   Expect a check failure quoting the answer, never a rounded fix. Covered in Tasks 1 and 7.
3. **A song whose first beat is not at 0 s**, or whose tempo makes non-integer bar seconds. Bar and beat to seconds
   must use `firstBeatSeconds`. Covered in Task 1.
4. **Phone events before the filmed span.** The screen at the span's first frame must already show them, with no
   reset at the span start. Covered in Task 3.
5. **A span of whole bars that is not one chorus**, for example bars 28–30. The render must still work if the shots
   tile exactly that span, and fail clearly if they don't. Covered in Tasks 1 and 9.

---

### Task 1: Shot list schema and checks (engine)

**Files:**
- Create: `src/schema/shots.ts`
- Modify: `src/schema/avatars.ts`, adding optional `shots`, `roles` and `span`, and a cross-check
- Modify: `src/schema/storyboard.ts`, adding `{ id: 'neonChorus', label: 'Neon (chorus)' }` to `AVATAR_SCENES`
  (the scene module comes in Task 2; until then the registry test from Task 2 is the one that fails)
- Test: `test/shots-schema.test.ts`

**Interfaces:**
- Produces:
  - **Literal types:** `RoleId`, `MarkId`, `ActionId`, `FramingId`, `MoveId` (named `CameraMoveId` to avoid clashing
    with `avatar/dance.ts`'s `MoveId`), `PhoneEventKind`. The literal arrays are `ROLES`, `MARKS`, `ACTIONS`,
    `FRAMINGS`, `CAMERA_MOVES`, `PHONE_EVENT_KINDS`.
  - **`SHOT_VOCABULARY`:** `{ sets: {id, description}[]; marks: …; actions: …; framings: …; moves: …; phoneEvents: … }`,
    each with a one-sentence plain-English description. It is the single source for the brain's prompt.
  - **Schemas and types:** `BarBeatSchema`, `ShotSchema`, `ShotListSchema`, and the types `BarBeat`, `Shot`
    (`{ from, to, set, cast: {who, mark, action}[], camera: 'auto' | {framing, on, move, side?} }`), `ShotList`
    (`{ shots, phone?: { contact, events: {at, kind, text?}[] } }`).
  - `barBeatSeconds(timing: Pick<AvatarVideoInput,'bpm'|'firstBeatSeconds'|'beatsPerBar'>, at: BarBeat): number`
  - `checkShotList(list: ShotList, o: { beatsPerBar: number; span: { fromBar: number; toBar: number }; boundRoles: readonly RoleId[] }): void`
    throws `Error` naming `shot N (bar B beat b)`.
  - **New `AvatarVideoInput` fields:**
    - `shots?: ShotList`;
    - `roles?: Partial<Record<RoleId, string>>` (role to avatar id);
    - `span?: { fromBar: number; toBar: number }`.

    The cross-check: `shots`, `roles` and `span` come together, and never with `storyboard`.

- [ ] **Step 1: Write the failing tests** in `test/shots-schema.test.ts`:
  - `barBeatSeconds({bpm:120, firstBeatSeconds:0.25, beatsPerBar:4}, {bar:28, beat:0})` gives `56.25`; at `{bar:1, beat:2}` it gives `3.25`.
  - Two shots tiling bars 28–36 (`{28,0}–{32,0}`, `{32,0}–{36,0}`) pass with `boundRoles:['singer','dancer1']`.
  - A gap or overlap between shots throws `/shot 2 .*does not start where shot 1 ends/`.
  - The first shot not starting at `span.fromBar` throws `/shot 1 .*must start at bar 28/`.
  - `beat: 4` with `beatsPerBar: 4` throws `/beat/`.
  - `beat: 1.37` throws `/shot 1 .*on a bar line or a sixteenth/`. Rule: `from` and `to` beats must be multiples of 0.25.
  - A role not in `boundRoles` throws `/dancer3.*not in this video/`.
  - Two cast members on one mark throws `/mark front/`.
  - `camera.on` not in the shot's cast throws `/films dancer1, who is not in shot 1/`.
  - `closeHands` on someone whose action is `dance` throws `/closeHands.*holds nothing/`. Only `phone` and `singPhone`
    hold something.
  - A phone event with `kind:'send'` and no `text` throws `/send.*needs text/`.
  - `AvatarVideoInputSchema` with both `storyboard` and `shots` fails with `/storyboard or shots, not both/`.
  - `SHOT_VOCABULARY.sets` lists `neonChorus` plus the four scene ids, each with a non-empty description.

- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run test/shots-schema.test.ts`. Expected: FAIL, cannot resolve `../src/schema/shots.js`.

- [ ] **Step 3: Implement `src/schema/shots.ts`, and the input fields and cross-check in `src/schema/avatars.ts`.**
  Only zod here (the website imports it). `checkShotList` is also called from `checkAvatarVideoInput` when `shots` is
  present, with `boundRoles = Object.keys(input.roles)`; it also checks that every bound avatar id is in `avatars`.

- [ ] **Step 4: Run the new tests and the existing schema tests.** Run: `npx vitest run test/shots-schema.test.ts test/avatar-storyboard.test.ts test/avatar-video.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(film): the shot list: schema, vocabulary, checks" -- src/schema/shots.ts src/schema/avatars.ts src/schema/storyboard.ts test/shots-schema.test.ts`

### Task 2: The neon chorus set (engine)

**Files:**
- Create: `src/dancefloor/scenes/neonChorus.tsx`
- Modify: `src/dancefloor/scenes/index.ts`, registering `neonChorus: NEON_CHORUS`
- Create: `src/film/marks.ts`
- Test: `test/film-marks.test.ts`

**Interfaces:**
- Consumes: `SceneDefinition` (`scenes/types.ts`) and `AvatarVideoInput.title`.
- Produces:
  - `NEON_CHORUS: SceneDefinition`;
  - `MARK_POSITIONS: Record<MarkId, [x: number, z: number]>` (metres, the front mark at the origin, the camera
    toward +z) = front [0, 0], left [-1.4, -0.9], right [1.4, -0.9], backLeft [-0.8, -1.8], backRight [0.8, -1.8];
  - `markPosition(mark: MarkId): [number, number]`.

- [ ] **Step 1: Write the failing tests.**
  - `SCENES.neonChorus.id === 'neonChorus'`.
  - Every `MarkId` has a position.
  - No two marks are closer than 1.0 m.
  - Every mark lies within `NEON_CHORUS.limits.maxDistance`.

- [ ] **Step 2: Run them.** `npx vitest run test/film-marks.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the scene.**
  - A dark reflective floor (a `MeshStandardMaterial` with metalness about 0.6 and roughness about 0.15), a back wall
    of neon tubes, and a large neon sign reading `input.title` in upper case.
  - Haze (fog), and two to four beams whose intensity follows `look.level`.
  - Colours from its own `palettes` (pinks, cyans, violets).
  - `limits` allow `minY` of about 0.3 (low shots) and a `maxDistance` of about 9.
  - No seams within 2 m of the marks.
  - Follow the structure of `scenes/stage.tsx`.

- [ ] **Step 4: Run the tests.** `npx vitest run test/film-marks.test.ts`. Expected: PASS.

- [ ] **Step 5: Take a still.** Run `scripts/render-avatar-still.mjs` (GPU env as in the Global Constraints) on the
  neon set with a storyboard of one chorus on `neonChorus` and camera `wide`. Read the PNG: the sign shows the title,
  the floor reflects, and nothing clips.

- [ ] **Step 6: Commit.** `git commit -m "feat(film): the neon chorus set and the marks" -- src/dancefloor/scenes/neonChorus.tsx src/dancefloor/scenes/index.ts src/film/marks.ts test/film-marks.test.ts`

### Task 3: The phone and its screen (engine)

**Files:**
- Create: `src/film/phoneScreen.ts`, the pure screen state and its drawing
- Create: `src/dancefloor/phone.ts`, the mesh, attached to the left hand like `mic.ts`
- Test: `test/film-phone.test.ts`

**Interfaces:**
- Consumes: `ShotList['phone']` and `barBeatSeconds`.
- Produces:
  - `PhoneScreenState = { contact: string; messages: { from: 'me' | 'them'; text: string }[]; typing: boolean; blocked: boolean; blockLit: number /* 0..1, fades over 0.6 s after blockPress */ }`;
  - `phoneScreenState(script: NonNullable<ShotList['phone']>, timing: Timing, t: number): PhoneScreenState`;
  - `drawPhoneScreen(ctx: CanvasRenderingContext2D, s: PhoneScreenState, w: number, h: number): void`;
  - `phone(): Group`, `givePhone(avatar: Avatar): void`, `setPhoneVisible(avatar: Avatar, on: boolean): void`.

- [ ] **Step 1: Write the failing tests**, for a script with `send "u up?"` at {28,0}, `blockPress` at {29,0},
  `unblock` at {29,2}, `typing` at {34,0} and `stopTyping` at {35,2}, at 120 bpm with the first beat at 0:
  - at t = 55 s: no messages, not blocked;
  - at t = 56.1: one message from `me`, `"u up?"`;
  - at t = 58.2: `blocked: true`, `blockLit` above 0.5;
  - at t = 59.5: `blocked: false`;
  - at t = 68.5: `typing: true`; at t = 71.5: `typing: false`;
  - **Review Focus 4:** the state at t = 56.1 is the same whether or not the span starts at bar 28. There is no span
    argument; the state depends only on events before t.
  - `drawPhoneScreen` on a stub context, recording `fillText` calls, writes the contact name and `"u up?"`.

- [ ] **Step 2: Run them.** `npx vitest run test/film-phone.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement both files.**
  - The screen is a `CanvasTexture` (512×1024) redrawn only when the state changes. Keep the last state's JSON and
    compare it.
  - The mesh is a 7.2 × 15 × 0.8 cm rounded body with the screen texture on its front.
  - It hangs on the normalized left hand bone, the screen facing the palm's opposite side, so it is readable when
    raised.

- [ ] **Step 4: Run the tests.** `npx vitest run test/film-phone.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(film): the phone and its chat screen" -- src/film/phoneScreen.ts src/dancefloor/phone.ts test/film-phone.test.ts`

### Task 4: The actions (engine)

**Files:**
- Create: `src/film/actions.ts`
- Modify: `src/avatar/dance.ts`, adding `phonePose` and `singPhonePose` beside `performPose`
- Test: `test/film-actions.test.ts`

**Interfaces:**
- Consumes: `performPose`, `composePose`, `blendPoses` (`avatar/dance.ts`), and the choreography in `dancefloor/choreo.ts`.
- Produces:
  - `phonePose(ctx: PerformContext): AvatarPose`. The left forearm is raised, the phone at chest-to-chin height in
    front of the face, the head tilted down about 15°, and the thumb flexing on the beat. The right arm holds the
    microphone low.
  - `singPhonePose(ctx: PerformContext): AvatarPose`. The microphone at the mouth as in `performPose`, the phone lower
    (at the waist), the head turned toward it on beats 3–4 of each bar.
  - `actionPose(action: ActionId, ctx: { song: DanceSong; dancer: Dancer; peaks: Peaks; t: number }): AvatarPose`.
    - `sing`: the current lead pose, from `dancerPose` with the dancer's `sings: true`.
    - `dance`: `dancerPose` with `sings: false`.
    - `phone` and `singPhone`: the dance legs composed with the new upper-body poses through `composePose`.
    - `idle`: a small sway.
  - `holdsSomething(action: ActionId): boolean`, true for `phone` and `singPhone`.

- [ ] **Step 1: Write the failing tests.**
  - `actionPose` returns a pose for every `ActionId`.
  - For `phone`, the left upper arm's rotation differs from `idle`'s by more than 0.5 rad.
  - `sing` and `singPhone` give the same right-arm rotations.
  - `holdsSomething('dance') === false`.
  - Two calls with the same `t` give deep-equal poses (purity).

- [ ] **Step 2: Run them.** `npx vitest run test/film-actions.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** Find `dancerPose`'s current signature in `AvatarVideo.tsx` / `choreo.ts`; move it to
  `choreo.ts` if it lives in the component, without changing its behaviour.

- [ ] **Step 4: Run the tests, plus the storyboard regression.** `npx vitest run test/film-actions.test.ts test/avatar-video.test.ts test/dance-clips.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(film): actions: sing, dance, phone, sing with phone, idle" -- src/film/actions.ts src/avatar/dance.ts test/film-actions.test.ts` (plus `choreo.ts` / `AvatarVideo.tsx` if `dancerPose` moved).

### Task 5: The cinematographer (engine)

**Files:**
- Create: `src/film/camera.ts`
- Test: `test/film-camera.test.ts`

**Interfaces:**
- Consumes: `ShotList`, `barBeatSeconds`, `AvatarVideoInput['lyrics']` (timed lines), `FOV`, `CameraLimits`, `Vec3`.
- Produces:
  - `FilmShot = { startSeconds; endSeconds; set: string; cast: Shot['cast']; framing: FramingId; on: RoleId; move: CameraMoveId; side: 'left'|'right'; sourceShot: number }`.
  - `planFilmShots(list: ShotList, input: Pick<AvatarVideoInput,'bpm'|'firstBeatSeconds'|'beatsPerBar'|'lyrics'|'voice'|'binSeconds'>): FilmShot[]`.
    Explicit cameras are copied. An `"auto"` shot is split into sub-shots:
    - cuts on every bar line, and on the first beat (rounded down to a sixteenth) of every lyric line starting inside it;
    - framing chosen by `hashInts(sourceShot, k)` from the allowed set: `closeHands` while a cast member holds
      something, `closeFace` while the lyric line is sung, `wide` or `high` on bars without voice, otherwise any;
    - never the same framing twice in a row, sides alternating;
    - `on` = the singer if cast, else the first cast member.
  - `SubjectPoints = { head: Vec3; chest: Vec3; hands: Vec3 }` (world space, read from the posed avatar by the composition).
  - `filmCameraPose(shot: FilmShot, t: number, subject: SubjectPoints, orientation: Orientation, limits: CameraLimits): { pose: CameraPose; fov: number }`.
    Per-framing offsets and lenses are in a table, `FRAMING_RIGS`. Moves are eased over the shot:
    - push and pull change the distance by ±20%;
    - an orbit turns 25°;
    - a drift slides 0.4 m;
    - `still` adds a sway of ≤1.5 cm at 0.3 Hz.

    The result is clamped to `limits`.
  - `usesPulse(framing: FramingId): boolean`, true only for `wide`, `medium`, `low` and `high`.

- [ ] **Step 1: Write the failing tests.** Fixture: one `"auto"` shot over bars 28–36, the Casper Pop chorus lines
  starting at bars 28, 30, 32 and 34, beat 0, voice loud throughout, the cast singer `phone` with two dancers `dance`.
  Assert:
  - every sub-shot boundary is on a bar line (8 sub-shots);
  - no two neighbours share a framing;
  - at least 5 distinct framings;
  - sides alternate;
  - planning twice gives identical output.

  Explicit-camera shots are copied unchanged. `filmCameraPose` for each framing, on a subject at the origin with a
  1.6 m head, gives positions within the neon set's limits. A `closeFace` camera is within 1.6 m of the head, and a
  `wide` one more than 4 m from the chest. `usesPulse('closeFace') === false`.

- [ ] **Step 2: Run them.** `npx vitest run test/film-camera.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run them.** Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(film): the cinematographer: auto cuts, framings, moves" -- src/film/camera.ts test/film-camera.test.ts`

### Task 6: Filming in the composition, and rendering a span (engine)

**Files:**
- Create: `src/film/FilmedFloor.tsx`, the shot-list counterpart of `DanceFloor`
- Modify: `src/dancefloor/AvatarVideo.tsx`, so that `AvatarVideoBody` renders `FilmedFloor` and no `Overlay` when
  `input.shots` is set, and is otherwise unchanged
- Modify: `src/render.ts`, so that `renderAvatarVideo` with `input.span` passes Remotion `frameRange`
  `[round(fromSec*fps), round(toSec*fps)-1]`, where the seconds come from `barBeatSeconds(input, {bar, beat:0})`
- Modify: `scripts/render-avatar-still.mjs`, to accept an input with `shots`
- Test: `test/render-options.test.ts`, extended with `test/film-floor.test.ts` (pure helpers only)

**Interfaces:**
- Consumes: everything from Tasks 1–5.
- Produces:
  - `FilmedFloor` (internal);
  - the pure helper `filmCast(input, shot: FilmShot): { avatarIndex: number; mark: MarkId; action: ActionId }[]`,
    which resolves roles through `input.roles` and throws on unbound roles;
  - `spanFrames(input, fps): [number, number]`, exported from `render.ts`.

- [ ] **Step 1: Write the failing tests.**
  - `spanFrames` for bars 28–36 at 120 bpm, first beat 0, 30 fps gives `[1680, 2159]`.
  - `filmCast` maps `singer` to the avatar index bound in `roles`.
  - An unbound role throws `/dancer2 is not bound/`.

- [ ] **Step 2: Run them.** `npx vitest run test/render-options.test.ts test/film-floor.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `FilmedFloor`.**
  - It builds the avatars named in `roles` only.
  - The singer gets the microphone; anyone whose action holds something gets the phone, visible only during those
    actions.
  - It places the cast on `markPosition` in the shot's set, poses each with `actionPose`, and reads `SubjectPoints`
    from the posed `on` avatar's head, chest and left-hand bones.
  - It takes the camera from `filmCameraPose`; the set's `look.pulse` is 0 unless `usesPulse`.
  - The phone screen comes from `phoneScreenState`.
  - It renders only the shot's set.

- [ ] **Step 4: Run the whole engine suite.** `npx vitest run`. Expected: all PASS. The storyboard suites must be
  untouched and green.

- [ ] **Step 5: Take stills.** Using the Task 7 fixture once it exists, or a hand-written 2-shot list until then, take
  one still per framing. Read each PNG: the subject is in frame, the phone screen is readable in `closeHands`, and
  nothing clips.

- [ ] **Step 6: Commit and push the engine.** `git commit -m "feat(film): shot-list videos: filmed floor, no overlay, render a bar span" -- <the files above>`, then `git push`. Note the commit hash for Task 7.

### Task 7: The DeepSeek writer (brain)

**Files:**
- Modify: `apps/brain/package.json`, bumping the `@casperaki/video` pin to the Task 6 commit; then `pnpm install`
- Create: `apps/brain/src/musicVideo/facts.ts`
- Create: `apps/brain/src/musicVideo/writer.ts`
- Test: `apps/brain/test/music-video-writer.spec.ts`

**Interfaces:**
- Consumes:
  - `ChatModel` (`src/llm/chatModel.ts`);
  - `songTiming` and `lyricLines` (`src/video/videoInput.ts`);
  - from the engine: `SHOT_VOCABULARY`, `ShotListSchema`, `checkShotList`.
- Produces:
  - `MusicVideoFacts = { title; genre?; bpm; beatsPerBar; sections: { name; fromBar; toBar; seconds; lines: { text; bar; beat }[]; rapLines: string[] }[] }`;
  - `musicVideoFacts(song: Song, title: string): MusicVideoFacts`. Line bar and beat come from `lyricLinesWithWords`
    start times converted to bar and beat;
  - `Treatment = { sections: { name; time: 'now' | 'memory'; setting: string; happens: string }[] }`;
  - `writeShotList(model: ChatModel, facts: MusicVideoFacts, o: { filmSections: (name: string) => boolean; dancers: number }): Promise<{ treatment: Treatment; shotList: ShotList }>`;
  - `MusicVideoWriterError extends Error` (its message quotes the answer).
  - **Section rule in this part:** `filmSections = name => /^chorus/.test(name)`; sections are filmed in song order
    and concatenated.

- [ ] **Step 1: Write the failing tests** with a scripted fake `ChatModel` (as `test/casting-writer.spec.ts` does):
  - the treatment prompt contains every section name and every lyric line;
  - each shot prompt contains the section's lines with `bar` and `beat`, every `SHOT_VOCABULARY` set, action and
    framing description, and `"dancer1"` and `"dancer2"` when `dancers: 2`;
  - a good scripted answer gives a `shotList` whose shots tile each chorus;
  - **Review Focus 2:** an answer with `beat: 1.37` rejects with `MusicVideoWriterError`, its message containing
    `1.37`;
  - an answer naming the set `"club2"` rejects, quoting it;
  - an answer that is not JSON rejects, quoting the first 300 characters;
  - the treatment asks for exactly one entry per section, and a missing section rejects.

- [ ] **Step 2: Run them.** `pnpm exec vitest run test/music-video-writer.spec.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - The prompts are plain English: what a music video shot is, what each listed word means (copied from
    `SHOT_VOCABULARY`), and the rules the check enforces (Task 1).
  - The style direction is: "the choruses are the present: the singer alone with her phone, dancing and singing with
    backup dancers, filmed with close-ups, frequent cuts and many angles; cut on bar lines and where lyric lines
    start". The "now" versus "memory" choice comes from the treatment, not hard-coded.
  - Use `thinking: false` for the shot calls and `thinking: true` for the treatment.
  - No repairs.

- [ ] **Step 4: Run them.** Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(brain): music video writer: treatment and chorus shot lists with DeepSeek" -- apps/brain/package.json pnpm-lock.yaml apps/brain/src/musicVideo/facts.ts apps/brain/src/musicVideo/writer.ts apps/brain/test/music-video-writer.spec.ts`

### Task 8: The `writeShotList` task and route (brain)

**Files:**
- Modify: `apps/brain/src/tasks/tasks.ts`, adding the task kind `musicVideoShotList` (follow `castingScript`, lines
  ~552–575 and ~865), to `NOTHING_TO_APPLY`
- Create: `apps/brain/src/routes/musicVideo.ts`, with `POST /api/songs/:id/music-video/shot-list` and body
  `{ dancers: 0..4 }`, answering 202 `{ taskId }`
- Modify: `apps/brain/src/bootstrap.ts`, mounting the router (503 when `ASSISTANT_LLM_URL` is not set, as for casting
  scripts)
- Test: `apps/brain/test/music-video-shot-list.spec.ts`

**Interfaces:**
- Consumes: `writeShotList` and `musicVideoFacts` (Task 7).
- Produces:
  - task kind `'musicVideoShotList'`;
  - result `{ treatment, shotList, dancers }` stored in the task row, and also written to
    `<taskFilesDir>/<taskId>/shot-list.json`;
  - `latestDone(store, ownerId, songId, 'musicVideoShotList')` usable by Task 9.

- [ ] **Step 1: Write the failing tests** (supertest, fake model, in-memory store, as in `test/casting-script.spec.ts`):
  - POST answers 202;
  - the task finishes `done` with the `shotList`;
  - `shot-list.json` exists;
  - a second POST while one runs gives 409;
  - with no model configured, 503;
  - a writer failure leaves the task `failed` with the writer's message.

- [ ] **Step 2: Run them.** `pnpm exec vitest run test/music-video-shot-list.spec.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run them, and the casting task suites.** `pnpm exec vitest run test/music-video-shot-list.spec.ts test/casting-script.spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(brain): the writeShotList task and route" -- <the files above>`

### Task 9: The music video render task (brain)

**Files:**
- Create: `apps/brain/src/musicVideo/input.ts`
- Modify: `apps/brain/src/tasks/tasks.ts`, adding the task kind `musicVideoRender` (follow `castingVideo`'s render
  step, around line 1357, with progress text)
- Modify: `apps/brain/src/routes/musicVideo.ts`, adding `POST /api/songs/:id/music-video/render` with body
  `{ shotListTaskId, span: { fromBar, toBar }, dancerIds: string[], quality: 'full'|'preview' }`; orientation is
  always landscape in this part
- Test: `apps/brain/test/music-video-render.spec.ts`

**Interfaces:**
- Consumes:
  - `songToAvatarInput` (`src/video/videoInput.ts`);
  - `songSinger` and `videoAvatars` (`src/avatars/videoAvatars.ts`);
  - `takeLevels` and `isLeadTake` (`src/casting/video.ts`);
  - `wavLevels` (`src/routes/renders.ts`);
  - `videos.exportSong` (`src/video/videoService.ts`);
  - `renderAvatarVideo` (engine), injected like `renderCastingVideo` in `CreateAppDeps`.
- Produces:
  - `musicVideoInput(args: { song; title; artist; audio: {path, durationSeconds}; masterWav: string; takesDir; ffmpegBin; singer: VideoAvatar; dancers: VideoAvatar[]; shotList: ShotList; span }): AvatarVideoInput`.
    - Levels: master from `wavLevels(masterWav, BIN)`, voice from `takeLevels(song, isLeadTake, …)`, with `BIN` the
      same bin size the website uses.
    - `roles`: `singer` and `dancer1..n`.
    - No `storyboard`.
  - The output file is `<videos dir>/<songId>/shots-landscape-<quality>.mp4`, with `status-shots-landscape-<quality>.json`.

- [ ] **Step 1: Write the failing tests**, with a fake renderer recording its request:
  - **Review Focus 1:** a song with no Sing take fails the POST with 400, `/no sung lead take: Sing it first/`;
  - a `shotListTaskId` that is not a finished `musicVideoShotList` of this song gives 400;
  - **Review Focus 5:** a span whose bars the shot list does not tile gives 400 with the engine check's message;
  - a good request gives the renderer an input with `shots`, `roles.singer`, `span`, no `storyboard`, `voice.length === master.length`;
  - `outPath` ends with `shots-landscape-preview.mp4`;
  - the website's `avatars-landscape-preview.mp4` is never touched.

- [ ] **Step 2: Run them.** `pnpm exec vitest run test/music-video-render.spec.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** Validate the shot list against the span before queueing, so a bad request fails at once.

- [ ] **Step 4: Run them, then the whole brain suite.** `pnpm exec vitest run test/music-video-render.spec.ts`, then `pnpm exec vitest run`. Expected: all PASS.

- [ ] **Step 5: Commit, push and deploy.**
  - Commit: `git commit -m "feat(brain): render a music video span from a written shot list" -- <the files above>`.
  - Then `git push` and `./deploy/datigator/deploy.sh`. Expected: "deployed".

### Task 10: The first Casper Pop chorus (operations)

- [ ] **Step 1:** Sign in as the demo account, then POST `/api/songs/9a46e5a870cf56b2/music-video/shot-list` with
  `{"dancers": 2}` (curl with a cookie jar, as in the band-video capture). Wait for the task to be `done`. If it
  fails, read the quoted answer, fix the prompt in Task 7 (with a test for the case), redeploy, and rerun.
- [ ] **Step 2:** Read `shot-list.json`.
  - Compare the first chorus against the design's bar table: at least five framings, cuts on bars and lines, the
    phone on "I hit block" and "did you type back".
  - Note any differences for the owner. Do not edit the list.
- [ ] **Step 3:** Copy it to `apps/brain/test/fixtures/shot-lists/casper-pop.json`, and add a test to
  `test/music-video-writer.spec.ts` that this fixture parses and tiles the choruses.
- [ ] **Step 4:** Take stills of the first chorus at one time inside each shot, with `render-avatar-still` on the
  input the render would use. Read them and fix framing problems in Task 5's `FRAMING_RIGS` (re-running that task's
  tests).
- [ ] **Step 5:** POST `/music-video/render` with `{ shotListTaskId, span: {fromBar: 28, toBar: 36}, dancerIds: [two
  of the demo user's avatars], quality: 'full' }`. Wait for it to finish, then check the file: about 16 s, 1920×1080,
  with audio.
- [ ] **Step 6:** Commit the fixture and its test. Update the memory notes (a new `music-video-shot-list.md`, with a
  pointer in `MEMORY.md`). Give the owner the scp command.

## Rulings in this plan

- **Ruling: no lead-in bar.** The design's lead-in bar (the last pre-chorus bar) is dropped. The span is exactly bars
  28–36, because shots must tile the span and the pre-chorus is not filmed in this part. Cost if wrong: the render
  starts abruptly on the downbeat, which can be revisited once verses are filmed.
- **Ruling: one composition.** `neonChorus` is added to the website's storyboard scenes too, since `SCENES` is keyed
  by the storyboard ids. Cost: the website offers one more scene, which is harmless.
