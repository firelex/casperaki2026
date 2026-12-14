# AI Producer Episodes, Plan 1: the first episode end to end

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From a brief, Deejay One (Claude; for now this Claude Code session) makes a song in the real Studio with visible clicks, and the run comes out as a narrated MP4 with the waits cut.

**Architecture:** A new Node app `apps/producer` runs a producer desk (a local server holding the browser, recording and log); the producer (for now the Claude Code session, calling the desk from Bash) chooses musical tools; a player performs each one by clicking the real Studio in headless Chromium with a drawn cursor. A recorder keeps CDP screencast frames and the page's own audio. The brain gains `/api/producer/*` routes that reuse the assistant's tools (dry run and summary), the listening model and the speech service. After the session the narration is voiced and an assembler cuts the MP4 from the session log. Click paths are declarative step lists kept in `apps/web` beside the UI they drive.

**Tech Stack:** TypeScript (ESM), Node 22, puppeteer-core with the Playwright Chromium (`~/.cache/ms-playwright/chromium-1208`), ffmpeg, vitest, express (brain), React (web).

**Spec:** `docs/superpowers/specs/2026-12-14-ai-producer-episodes-design.md`

**Later plans (not this one):** Plan 2: click paths for every remaining assistant tool (sections, drums, ACE layers, ad-libs, rap, vocal FX, Pro mix), the Studio controls they lack, and the coverage test made total. Plan 3: Gemini against Music Flamingo on the same clips. Later: the API driver (Claude through the Messages API, `claude-opus-5-5`, adaptive thinking, effort high, streaming, `fallbacks: "default"`, caching on tools and system; key in `~/.config/casperaki/producer.env`), when the owner wants episodes without a Claude Code session.

## Global Constraints

- The producer is this Claude Code session for now (owner 2026-12-14: no separate login while testing); it reads `/persona` and calls the desk through `pnpm -C apps/producer do`. No Anthropic SDK in this plan.
- Fail loud (owner's global rule): no silent catch, no defaults that hide a missing value. The only error that goes back to Claude instead of stopping the session is the assistant's `ToolError` (a refusal with a reason), caught off camera.
- The video shows only what happened: every song change is made by the player's clicks in the Studio. The dry run on the brain only checks the arguments and words the summary; its song is never applied to the page.
- The producer works in the demo account (`demo-user`), where Deejay One's singer lives. Spec correction: the spec says "a dedicated producer account"; the demo sign-in has one owner, so the episodes' songs are demo-account songs. Update the spec's "Calls made by the designer" in Task 1.
- Deejay One: avatar `a-439478ca4c06`, singer `u-b227dc19d568` (Male singer 1); his voice is that singer's speaking voice (`SpeakingVoices.get('demo-user', 'u-b227dc19d568', false)`).
- The Studio is reached at `http://127.0.0.1:16500` with the request header `x-gateway-login: producer` (needed for the demo sign-in).
- Episode length: 5 to 10 minutes after the cut. The producer's budget: at most 1,100 spoken words and at most 6 listens.
- Viewport 1920×1080. Output folder: `~/casperaki-data/producer/<yyyy-mm-dd>-<slug>/`.
- Labels: a control the player uses has `data-producer="<label>"`, plus `data-producer-key="<value>"` when there are several of it (a track, a section, a sound). Never select by position or visible text.
- LLM prompts in plain English (owner's rule).
- Run targeted tests only (`AGENTS.md`); `pnpm -C apps/brain test:fast` files named per task.
- No local `vite build` of `apps/web` in the shared tree (it goes live at once); the live Studio changes ship through `deploy.sh` only, and the browser tests in this plan run against a second brain with `BRAIN_DEMO_LOGIN` on its own port as the memory notes describe.
- Never leave changes staged in the shared tree: `git add <files> && git commit` in one command.

## Review Focus

1. A tool the producer calls while a job (Sing, Write lyrics) is still running, or while playback runs: the player must wait for the page to settle (no pending edit) before clicking, and the click path must not cut playback the producer started unless the tool is `stop`. Test in Task 5 (`waits for edits to settle before the next tool`).
2. A random tool (new pattern, add track, new song) whose result differs from the dry run: the check compares only what the tool promises (the named track's notes changed; one more track of that family), never the whole song. Test in Task 5 (`new_pattern passes when only the pattern differs from the dry run`).
3. A `ToolError` (wrong section name, sound of the wrong kind): no click happens, Claude gets the error, and the assembler cuts that stretch. Tests in Tasks 5 and 7.
4. Resuming after a failure at a late step: the song id, the log and the recorded segments up to the last finished step are reused; nothing after it is replayed. Test in Task 6 (`resume continues from the last finished step`).
5. A listen asked for a section that is shorter than the clip length, or the last section: the clip ends at the song's end, never past it. Test in Task 4 (`listen clip stops at the song end`).

---

### Task 1: The Studio's producer bridge and audio tap

**Files:**
- Create: `apps/web/src/producer/bridge.ts`, `apps/web/src/producer/bridge.test.ts`
- Create: `apps/web/src/editor/useSongFacts.ts` (the facts AssistantPanel computes today, moved out unchanged)
- Modify: `apps/web/src/editor/AssistantPanel.tsx` (use `useSongFacts`), the Song editor page that mounts AssistantPanel (mount `useProducerBridge`), `apps/web/src/audio/livePlayer.ts` (an output tap)
- Modify: `docs/superpowers/specs/2026-12-14-ai-producer-episodes-design.md` (account correction above)

**Interfaces:**
- Produces (in the page, only when `sessionStorage.getItem('casperakiProducer') === '1'`): `window.__casperakiProducer: ProducerBridge`

```ts
export interface ProducerSnapshot {
  readonly songId: string; readonly song: Song; readonly title: string; readonly pro: boolean;
  readonly mix?: MixSnapshot; readonly levels?: Levels; readonly parts?: readonly TrackPart[];
  readonly problems: { readonly mix?: string; readonly levels?: string };
  readonly mixOverrides?: MixOverrides;
  readonly playing: boolean;
  /** An edit is being applied or rendered: the player waits until false. */
  readonly settling: boolean;
  readonly jobs: readonly { readonly id: string; readonly label: string; readonly state: 'queued' | 'running' | 'done' | 'failed' }[];
}
export interface ProducerBridge {
  snapshot(): ProducerSnapshot;
  /** Starts sending the player's output as 1-second WebM/Opus chunks to window.__producerAudioChunk(base64, startedAtMs). */
  startAudioTap(): void;
}
```
- `livePlayer.ts`: `tapOutput(): MediaStream` (a `MediaStreamAudioDestinationNode` fed from the master output; the normal output stays connected).
- `startedAtMs` and every other time in this plan are `performance.timeOrigin + performance.now()` in the page, i.e. epoch milliseconds, so page and runner share one clock.

- [ ] **Step 1: Write the failing tests** in `bridge.test.ts`: `not installed without the session flag` (`window.__casperakiProducer` undefined); `snapshot returns the editor's song, title and pro flag`; `settling is true while an edit is pending`; `jobs lists the editor's tasks with their states`. Render with the editor's existing test setup (`setup-header.ts` stand-ins).
- [ ] **Step 2: Run** `pnpm -C apps/web vitest run src/producer/bridge.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Move the facts into `useSongFacts(…)`** returning exactly what AssistantPanel sends as `extraBody` today (`song, title, pro, mix, levels, parts, problems, mixOverrides`); AssistantPanel uses it. Then `useProducerBridge(facts, editState, tasks)` installs the bridge when the flag is set, and `tapOutput()` in livePlayer.
- [ ] **Step 4: Run** the bridge test and the existing `AssistantPanel` tests. Expected: PASS.
- [ ] **Step 5: Commit** (with the spec correction): `git add <files> && git commit -m "feat(producer): Studio bridge for the AI producer (song facts, settling, jobs, audio tap)"`

### Task 2: `apps/producer`: browser session and recorder

**Files:**
- Create: `apps/producer/package.json` (`@casperaki/producer`, ESM, deps `puppeteer-core`, `zod`, `@casperaki/song-schema`; scripts `test`, `test:live`, `desk`, `do`, `cut`), `tsconfig.json`, `vitest.config.ts` (`test:live` = files under `src/**/*.live.test.ts`, skipped by `test`)
- Create: `apps/producer/src/config.ts`, `src/studio.ts`, `src/recorder.ts`, `src/recorder.test.ts`, `src/studio.live.test.ts`

**Interfaces:**
- `loadConfig(env): ProducerConfig` with `brainUrl` (required), `chromePath` (required), `outRoot` (required). A missing value throws naming the variable (`PRODUCER_BRAIN_URL`, `PRODUCER_CHROME`, `PRODUCER_OUT_DIR`).
- `openStudio(cfg, opts: { songId?: string; headless: true }): Promise<Studio>` where
  `interface Studio { page: Page; snapshot(): Promise<ProducerSnapshot>; waitSettled(timeoutMs: number): Promise<void>; openSong(songId: string): Promise<void>; close(): Promise<void> }`. It sets `x-gateway-login: producer`, signs in through the demo sign-in, sets the session flag before the app loads, viewport 1920×1080.
- `startRecording(studio, segmentDir): Promise<Recording>`; `interface Recording { stop(): Promise<SegmentFiles> }`; `SegmentFiles = { frames: { file: string; atMs: number }[]; audio: { file: string; atMs: number }[] }`. Video: CDP `Page.startScreencast` (jpeg, quality 90, 1920×1080), each frame saved with its `metadata.timestamp` in ms. Audio: `page.exposeFunction('__producerAudioChunk', …)` then `bridge.startAudioTap()`.
- `framesToConcatList(frames, endMs): string`: an ffmpeg concat list where each frame lasts until the next (the last until `endMs`).

- [ ] **Step 1: Write the failing unit tests** (`recorder.test.ts`): `framesToConcatList gives each frame the time to the next`; `the last frame lasts until endMs`; `throws for frames out of time order`.
- [ ] **Step 2: Run** `pnpm -C apps/producer test`. Expected: FAIL.
- [ ] **Step 3: Implement** `config.ts`, `studio.ts`, `recorder.ts`.
- [ ] **Step 4: Write the live test** `studio.live.test.ts`: `records ten seconds of the Studio playing`: open a demo song, start recording, click play through the page's own play button, stop after 10 s; render the frames and audio to `probe.mp4` with ffmpeg; assert duration ≥ 9.5 s, ≥ 100 frames, and ffmpeg `volumedetect` mean volume above −50 dB.
- [ ] **Step 5: Run** `pnpm -C apps/producer test && pnpm -C apps/producer test:live` against the second brain. Expected: PASS. If headless Chrome gives no audio or no frames, stop and report: this proves the capture method.
- [ ] **Step 6: Commit** `feat(producer): Studio session and recorder (screencast frames + the page's own audio)`

### Task 3: Click paths, labels and the player

**Files:**
- Create: `apps/web/src/producer/clickPaths.ts`, `apps/web/src/producer/clickPaths.test.ts`
- Modify: the Studio components holding the controls below (add `data-producer` / `data-producer-key`)
- Create: `apps/producer/src/player.ts`, `apps/producer/src/cursor.ts`, `apps/producer/src/cursor.test.ts`, `apps/producer/src/player.live.test.ts`

**Interfaces:**

```ts
// apps/web/src/producer/clickPaths.ts (pure data; imported by apps/producer through the workspace)
export type Target = { readonly label: string; readonly key?: string };
export type Step =
  | { readonly do: 'click'; readonly target: Target }
  | { readonly do: 'rightClick'; readonly target: Target }
  | { readonly do: 'type'; readonly target: Target; readonly text: string }
  | { readonly do: 'waitFor'; readonly target: Target }
  | { readonly do: 'hover'; readonly target: Target; readonly ms: number };
export interface ClickPath<A> {
  readonly tool: string;
  steps(args: A, song: Song): readonly Step[];
  /** What must be true after the steps, compared with the dry run (Task 5). 'exact': page song deep-equals the dry run's song. */
  readonly check: 'exact' | 'none' | ((before: Song, after: Song, args: A) => string | null);
}
export const CLICK_PATHS: Readonly<Record<string, ClickPath<any>>>;
/** Tools the producer may use with nothing shown (they only read). */
export const OFF_SCREEN_TOOLS: readonly string[];
```

Tools in this plan: click paths for `new_song`, `play`, `stop`, `loop_section`, `mute_track`, `unmute_track`, `solo_track`, `unsolo_track`, `change_sound`, `new_pattern`, `add_track`, `remove_track`, `write_lyrics`, `sing`, `save`, `export_audio`; off screen: `get_song`, `get_track_options`, `search_sounds`, `get_drum_kit`, `read_guide`, `explain_chords`, `explain_melody`, `explain_section`, `get_part`, `get_levels`, `list_singers`, `list_jobs`.

- Checks: `exact` for `change_sound`, `remove_track`, `mute/unmute/solo/unsolo` (page state only, song unchanged), `save`; `none` for `play`, `stop`, `loop_section`, `export_audio`; functions for `new_pattern` ("the track's notes changed"), `add_track` ("one more track of that family, playing in the named sections"), `new_song` ("a song of that genre, key and tempo is open"), `write_lyrics` and `sing` ("the job was queued", read from `snapshot().jobs`).
- `cursor.ts`: `cursorPath(from: Point, to: Point, rng: () => number): Point[]`: a curved path (one random control point) of 20 to 45 points, slowing near the target; and `installCursor(page)` draws a 28 px arrow that follows `mousemove` (the screenshot shows it; headless Chrome draws no cursor).
- `player.ts`: `perform(studio: Studio, steps: readonly Step[], log: (event: StepEvent) => void): Promise<void>`. Each step: wait for the target (selector `[data-producer="<label>"]` plus `[data-producer-key="<key>"]`), move the cursor along `cursorPath`, then the real mouse event (`page.mouse.click` at the element's centre), typing with 60–120 ms per key. A missing target after 10 s throws `PlayerError` naming the tool, step and label. `StepEvent = { atMs: number; kind: 'move' | 'click' | 'type'; label: string }`.

- [ ] **Step 1: Write the failing tests.** `clickPaths.test.ts`: `every label a click path uses exists as data-producer in apps/web/src` (read the `.tsx` files and find `data-producer="<label>"` literals); `change_sound clicks the track menu, Change sound, types in the search and picks the sound by key`; `every tool in CLICK_PATHS and OFF_SCREEN_TOOLS is an assistant tool name` (list copied from `apps/brain/src/assistant/tools.ts` names via a JSON the brain writes in Task 4: `apps/web/src/producer/assistantTools.json`). `cursor.test.ts`: `starts at from and ends at to`; `20 to 45 points`; `the last steps are shorter than the first`.
- [ ] **Step 2: Run** `pnpm -C apps/web vitest run src/producer/clickPaths.test.ts` and `pnpm -C apps/producer test`. Expected: FAIL.
- [ ] **Step 3: Add the labels** to the Studio controls these paths need, then write the paths, `cursor.ts`, `player.ts`.
- [ ] **Step 4: Write the live test** `player.live.test.ts`: on a copy of a demo song, for each click path with an `exact` or function check, perform it and assert the check holds on the page's song (use the brain dry run from Task 4 for `exact`).
- [ ] **Step 5: Run** the unit tests and `pnpm -C apps/producer test:live`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(producer): click paths for the first episode's tools, Studio labels, the player and its cursor`

### Task 4: Brain routes for the producer

**Files:**
- Create: `apps/brain/src/producer/routes.ts`, `apps/brain/src/producer/routes.test.ts`, `apps/brain/scripts/write-assistant-tools.ts` (writes `apps/web/src/producer/assistantTools.json`: the tool names)
- Modify: `apps/brain/src/bootstrap.ts` (mount after the assistant router), `apps/brain/package.json` (script `producer:tools`)

**Interfaces (all behind `requireSession`, owner = `ownerOf(req)`):**
- `GET /api/producer/tools?pro=0|1` → `{ tools: ReturnType<typeof toolSpecs> }`.
- `POST /api/producer/tool` body `{ name, args, snapshot: ProducerSnapshot }` → `200 { summary, song?, action? }` from `runTool(name, args, ctx)` with the same `ToolContext` the assistant route builds (jobs, loudness included); a `ToolError` → `422 { error: message }`. Nothing is saved.
- `POST /api/producer/listen` body `{ songId, question, fromSection?: string, seconds: number (5–60) }` → `{ text, clip: { fromS, toS } }`. Exports with `videos.exportSong(owner, songId)`, cuts the clip with ffmpeg from the section's start (or 0) for `seconds`, ending at the song's end at the latest, asks `MusicListener.describe(clip, question)`. The listener is the brain's `MusicFlamingoListener` (`MUSIC_LISTENING_URL`); unset → 503 naming the variable.
- `POST /api/producer/voice` body `{ lines: { id: string; text: string; direction?: string }[] }` → `{ lines: { id, file, seconds }[] }` (files under `BRAIN_TASK_FILES_DIR/producer/<uuid>/voices`, served by `GET /api/producer/voice-files/:uuid/:file`). Voice: Deejay One's singer speaking voice as castings build it (`speakingSinger` + `speakingVoices.get` as in `bootstrap.ts` casting wiring), sent with `speakLines`. No speaking voice → 409 naming the singer.

- [ ] **Step 1: Write the failing tests** (`routes.test.ts`, supertest-style like the other route tests, fakes for listener, exporter and speech): `tool returns the assistant's summary and does not save`; `tool answers 422 with the refusal for an unknown section`; `listen cuts from the section start`; `listen clip stops at the song end`; `listen answers 503 without MUSIC_LISTENING_URL`; `voice speaks every line in Deejay One's speaking voice`; `voice answers 409 when the singer has no speaking voice`.
- [ ] **Step 2: Run** `pnpm -C apps/brain vitest run src/producer/routes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `routes.ts`, mount it, add the tools-JSON script and run it once.
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `feat(brain): producer routes (tool dry run, listening, Deejay One's voice)`

### Task 5: Carrying out a tool

**Files:**
- Create: `apps/producer/src/perform.ts`, `apps/producer/src/perform.test.ts`, `apps/producer/src/brainClient.ts`

**Interfaces:**
- `brainClient(cfg, cookie)`: `tools(pro)`, `dryRun(name, args, snapshot)` → `{ ok: true; summary; song? } | { ok: false; error }`, `listen(...)`, `voice(lines)`; HTTP errors other than 422 throw.
- `performTool(deps: { studio; brain; player: typeof perform; now(): number }, name: string, args: unknown): Promise<ToolOutcome>` where `ToolOutcome = { kind: 'done'; summary: string; startMs: number; endMs: number } | { kind: 'refused'; error: string; startMs: number; endMs: number }`.
  Order: `studio.waitSettled(60_000)` → snapshot → dry run (refused → return `refused`, no click) → off-screen tool → return the dry-run summary → otherwise `perform(steps)` → `waitSettled` → snapshot → run the path's check against the dry run (`exact`: deep-equal songs; function: its message) → a failed check throws `PlayerError` with the message (fail loud) → `done` with the dry-run summary.

- [ ] **Step 1: Write the failing tests** with a fake studio, brain and player: `refused tool clicks nothing`; `off-screen tool returns the dry-run summary without clicking`; `exact check fails loud when the page song differs`; `new_pattern passes when only the pattern differs from the dry run`; `waits for edits to settle before the next tool`.
- [ ] **Step 2: Run** `pnpm -C apps/producer test`. Expected: FAIL.
- [ ] **Step 3: Implement** `brainClient.ts`, `perform.ts`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(producer): carry out a tool: dry run, clicks, check`

### Task 6: The producer desk (Deejay One's session, driven from Claude Code)

Owner 2026-12-14: while we test, the producer is the Claude Code session itself (no API key). The desk is a small
local server that holds the browser, the recording and the session log; whoever is the producer calls its tools.
Claude Code calls them through a CLI from Bash; a later plan adds the API driver (Claude through the Messages API)
on the same desk, unchanged.

**Files:**
- Create: `apps/producer/src/desk.ts`, `apps/producer/src/deskCli.ts`, `apps/producer/src/persona.ts`, `apps/producer/src/sessionLog.ts`, `apps/producer/src/desk.test.ts`, `apps/producer/src/sessionLog.test.ts`

**Interfaces:**
- `startDesk(deps: { studio; brain; perform: typeof performTool; now }, opts: { episodeDir: string; brief?: string; port: 16590 }): Promise<Desk>`: an HTTP server on 127.0.0.1 only.
  - `GET /tools` → the brain's tools filtered to `CLICK_PATHS` ∪ `OFF_SCREEN_TOOLS`, plus the producer tools below (name, description, JSON schema).
  - `GET /persona` → `systemPrompt(brief, budget)` (the producer reads it once at the start and follows it).
  - `POST /tool { name, args }` → `ToolOutcome` (Task 5); a refusal comes back as `{ kind: 'refused', error }` with status 200, everything else that fails is 500 with the message and the desk stays up for a resume.
  - Producer tools on the same route: `say { text, direction? }` (≤ 40 words; spoken over what happens next), `listen { question, fromSection?, seconds }` (on screen: the `play` click path from that section, `seconds` of playback, then `stop`; the answer from `/api/producer/listen` about the same stretch), `wait_for_jobs {}` (until every job in `snapshot().jobs` is done; a failed job → 500), `finish {}` (refused unless the song was exported; stops recording and closes the log).
  - `GET /status` → `{ songId, words, listens, budget, lastStep }` so the producer can pace itself.
- `deskCli.ts` (scripts in `apps/producer/package.json`): `desk -- start --brief "<text>"` (creates the episode folder, opens the Studio, starts the desk, prints the folder), `desk -- resume <episodeDir>` (reopens the log's song, continues the log), `do -- <tool> '<json args>'` (prints the outcome as JSON; exit 1 on a 500).
- `sessionLog.ts`: JSONL at `<episodeDir>/session.jsonl`: `{ t: 'say', atMs, id, text, direction? } | { t: 'tool', name, args, outcome: ToolOutcome } | { t: 'listen', startMs, endMs, question, answer } | { t: 'wait', startMs, endMs, what } | { t: 'segment', dir, startMs, endMs } | { t: 'song', songId }`; `readLog(dir)`, `appendLog(dir, entry)`, `lastFinishedStep(dir)`. Recording: a new segment starts with every tool that shows something and stops when it ends.
- `persona.ts`: `systemPrompt(brief: string, budget: { words: 1100; listens: 6 }): string`. Plain English. Must say: you are Deejay One (his backstory from `apps/web/src/pages/tv/videos.ts`), a producer recording a YouTube session; present the brief's idea as your own; make a whole song from a new song to the export; explain choices casually as a producer would, the reason slipped in, never a lecture; every reaction must rest on what a tool showed (score, levels, the listener's answer), never invented; narrate with `say` before or while you act; listen at key moments; you never claim to be human; stay within the budget.

- [ ] **Step 1: Write the failing tests** (`desk.test.ts`, fake studio/brain/perform, real HTTP on a random port): `tools lists only tools with a click path or off screen, plus the producer tools`; `a refused tool comes back refused and clicks nothing`; `say lines are logged with their time and counted against the budget`; `finish is refused before export`; `a failing tool answers 500 and the desk stays up`; `resume continues from the last finished step` (log with three finished steps → the song is reopened, nothing is performed again, the next tool is logged after them). `sessionLog.test.ts`: `reads back what was appended`; `lastFinishedStep ignores a half-written last line`.
- [ ] **Step 2: Run** `pnpm -C apps/producer test`. Expected: FAIL.
- [ ] **Step 3: Implement** `persona.ts`, `sessionLog.ts`, `desk.ts`, `deskCli.ts`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(producer): the producer desk: Deejay One's tools over a local server, persona, resumable log`

### Task 7: Narration and the cut

**Files:**
- Create: `apps/producer/src/edit.ts`, `apps/producer/src/edit.test.ts`, `apps/producer/src/render.ts`, `apps/producer/src/render.live.test.ts`

**Interfaces:**
- `planEdit(log: LogEntry[], voices: Map<string, { file: string; seconds: number }>): EditPlan` where `EditPlan = { clips: Clip[]; totalS: number; avatarBox: { x: 1500; y: 660; w: 380; h: 380 } }` and `Clip = { fromMs: number; toMs: number; speed: number; narration?: { id: string; file: string; atS: number }; music: 'full' | 'ducked' | 'off' }`.
  Rules (from the spec): each `say` line plays over the next shown action; when the line is longer than its action, the action's last frame is held; a `wait` becomes 2 s at speed 8 with music off; a `refused` tool's stretch is cut; a `listen` keeps at most 20 s of what played (from its start); music under narration is ducked by 12 dB; Claude's thinking time between steps (no recording) is not in the video. `planEdit` throws when `totalS` is outside 300–600 s, naming the total.
- `renderEpisode(plan, segments, outFile)`: ffmpeg (concat of frame lists per clip, `setpts` for speed, `amix` of narration and the page audio with `volume` for ducking), 1920×1080, 30 fps, H.264 + AAC. Also writes `edit.json` (the plan) next to it.

- [ ] **Step 1: Write the failing tests** (`edit.test.ts`): `a say line sits over the next action`; `a long line holds the action's last frame`; `a wait becomes two seconds at speed 8 without music`; `a refused tool is cut`; `a listen keeps at most 20 seconds`; `music is ducked under narration`; `throws when the cut is shorter than 5 minutes`.
- [ ] **Step 2: Run** `pnpm -C apps/producer test`. Expected: FAIL.
- [ ] **Step 3: Implement** `edit.ts`, `render.ts`.
- [ ] **Step 4: Write and run the live test** `render.live.test.ts`: from the Task 2 probe segment and a synthetic log (one say line voiced by the brain, one 10 s listen, one wait) with the length check off for the test (`planEdit(..., { minS: 0 })`), render and assert: the MP4 is 1920×1080, has audio, and lasts the plan's `totalS` within 0.2 s.
- [ ] **Step 5: Commit** `feat(producer): narration voicing and the episode cut`

### Task 8: The cut command and the first real episode

**Files:**
- Create: `apps/producer/src/cutCli.ts`, `apps/producer/README.md`
- Modify: `docs/78-studio-assistant.md` (a short "AI producer" section: where the click paths live; a new tool needs a click path or a place in `OFF_SCREEN_TOOLS`)

**Interfaces:**
- `pnpm -C apps/producer cut -- <episodeDir>`: voices every `say` line in one `/api/producer/voice` call, plans and renders `episode.mp4` in the folder, prints the path and an scp line for the Mac (owner's rule: `scp 'roli79@datigator:~/casperaki-data/producer/<dir>/*.mp4' .`).

- [ ] **Step 1: Implement** `cutCli.ts` and the README (the three `PRODUCER_*` variables; the brain needs `MUSIC_LISTENING_URL` and the speech service; how a Claude Code session runs an episode: `desk -- start --brief`, read `/persona`, act through `do`, `finish`, then `cut`).
- [ ] **Step 2: Run the first episode** against the live brain (deployed through `deploy.sh` with Tasks 1, 3 and 4 merged), with this Claude Code session as Deejay One: `pnpm -C apps/producer desk -- start --brief "dark Techno, something about leaving the city"`, then the session through `do`, then `cut`. Expected: `episode.mp4` of 5–10 minutes; watch it end to end and note what looks wrong (clicks, timing, narration tone).
- [ ] **Step 3: Commit** `feat(producer): cut command` and give the owner the scp line and the notes from Step 2.
