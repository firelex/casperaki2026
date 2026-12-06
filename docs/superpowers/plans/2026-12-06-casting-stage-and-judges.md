# Casting: Stage and Judges Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new casting is the song's performance (intro to first chorus) followed by the four judges in a 2×2 grid of
windows giving comments and yes/no votes, written by one streamed DeepSeek call, voiced in one batch, playing in the
1 in 360 live player.

**Architecture:** A new "stage" format beside the old show:
- **Brain:** writes a stage script (one call, lines streamed), lays out a stage timeline (`format: 'stage'`, segments
  `performance` then `judges`) and mixes a simpler soundtrack.
- **Engine (casperaki-video):** accepts the stage timeline. For it, the scene draws only the performance and a judges'
  panel: the four judges placed in a 2×2 grid in front of a plain backdrop, filmed by one fixed camera, with the window
  frames, names, speaking highlight and vote badges drawn on the 2D overlay.
- **Old castings:** their stored scripts and timelines keep playing through the old code paths.

This plan is stage A of the design. Stage B, "play at once" (the song plays at once and the lines stream into the
browser), gets its own plan once stage A is measured.

**Tech Stack:** TypeScript, zod, vitest (brain: `pnpm -C apps/brain test`; engine: `pnpm test`), React Three Fiber
(engine), DeepSeek on vLLM (`ChatModel.stream`, apps/brain/src/llm/chatModel.ts), the speech service's batched
`lines` stage (unchanged).

**Spec:** docs/superpowers/specs/2026-12-06-casting-stage-and-judges-design.md

## Global Constraints

- **No fallbacks:** a missing value or a broken answer throws, naming what is wrong. There is no silent default and no
  "try the other path".
- **Plain English prompts:** every language-model prompt is plain English and understandable without this codebase.
- **Judges:** the same four (Ice, Nicky, Love, Bob), with the same voices, profiles (`JUDGES` in cast.ts), VRMs and
  outcome draw (`drawVerdict`, `verdictVotes`).
- **The singer does not speak** in the stage format. The stage soundtrack needs no singer speaking voice.
- **The performance** is `performanceCut` (intro, pre-chorus if any, first chorus) plus `PERFORMANCE_FADE` (3 s), as now.
- **Engine branch:** engine work goes on casperaki-video **main**, from the worktree `~/apps/casperaki-video-live`
  (branch feat/live-casting, at 268cac5 = main). The app's pin, in both apps/brain/package.json and
  apps/web/package.json, moves to the new main commit.
- **Shared app tree:** commit only your own files, by path. Never stage, stash or commit other sessions' changes. Web
  changes go live only through `deploy/datigator/deploy.sh`, which the owner runs.
- **Tests:** run the targeted specs only, not the full suites. After a src change, rebuild the engine dist (`pnpm build`
  in the engine worktree) before brain tests, since they import the built engine.

## Review Focus

1. **A judge never voting, voting twice, or voting the wrong way.** Expected: the script is rejected with reasons, and
   rewritten once. Tested in Task 2.
2. **Ice's vote not last.** Expected: the same rejection. Tested in Task 2.
3. **An old casting (director script and timeline) opened in the live player after the change.** Expected: it plays as
   before. Tested in Tasks 1 and 4.
4. **The stream ending mid-line.** Expected: a half line never reaches onLine, and an unfinished stream throws.
   Tested in Task 2.
5. **A song whose first chorus ends past the export's end.** Expected: the existing `layOut` error, kept in
   `layOutStage`. Tested in Task 3.

---

### Task 1: Engine — the stage timeline in the schema

**Files:**
- Modify: `~/apps/casperaki-video-live/src/schema/casting.ts` (SEGMENT_ORDER, REQUIRED_SEGMENTS,
  segmentOrderProblem, CastingTimelineSchema)
- Test: `~/apps/casperaki-video-live/test/casting-stage-schema.test.ts`

**Interfaces:**
- Produces:
  - `SEGMENT_ORDER` gains `'judges'` (after `'closing'`).
  - `CastingTimelineSchema` gains `format: z.enum(['show','stage']).default('show')`.
    - For `'stage'`, `plan` is absent.
    - For `'stage'`, there is `votesAt: { ice, nicky, love, bob: number }`, the second each judge's vote is said.
  - `segmentOrderProblem(kinds, format: 'show' | 'stage')`:
    - `'stage'` requires exactly `['performance','judges']`, in that order, starting at 0.
    - `'show'` behaves as today.
  - `CastingVideoInputSchema` is unchanged apart from the timeline.

- [ ] **Step 1: Write the failing tests**
  - `parses a stage timeline`: segments performance [0, 49] and judges [49, 75]; lines with speaker in ice, nicky, love
    and bob; votesAt within the judges segment. Expect success.
  - `rejects a stage timeline with a backstage segment`: expect `segmentOrderProblem(['backstage','performance','judges'],'stage')`
    to name the extra segment.
  - `rejects a stage timeline with a narrator or singer line`.
  - `rejects a vote time outside the judges segment`.
  - `old show timeline still parses`: the fixture of an existing show timeline in test/fixtures, with no format, gets
    `format: 'show'`.
- [ ] **Step 2: Run** `pnpm vitest run test/casting-stage-schema.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use a zod discriminated union on `format`, or refines.
- [ ] **Step 4: Run** the new test and `test/casting-plan.test.ts`, `test/casting-shots.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(casting): a stage timeline (the performance, then the judges' panel)`.

### Task 2: Brain — the stage script, one streamed call

**Files:**
- Create: `apps/brain/src/casting/stageWriter.ts`
- Modify: `apps/brain/src/casting/writer.ts`. `CastingScript` becomes `ShowScript | StageScript`;
  `storedCastingScript` reads both; `scriptScenes` returns `[{scene:'judges', lines}]` for a stage script; `SceneId`
  gains `'judges'`.
- Test: `apps/brain/test/casting-stage-writer.spec.ts`. The fake streaming chat goes in `test/fakeCastingChat.ts`.

**Interfaces:**
- Consumes: `ChatModel.stream` (chatModel.ts), `JUDGES`, `JURY_DYNAMIC`, `JURY_RULES` (cast.ts), `CastingFacts`
  (facts.ts).
- Produces:
  - `interface StageLine extends ScriptLine { readonly vote?: Vote }`.
  - `interface StageScript { readonly format: 'stage'; outcome; votes; lines: readonly StageLine[] }`.
  - `writeStageScript(chat: ChatModel, facts: CastingFacts, outcome: Outcome, votes: Record<JudgeId, Vote>, signal: AbortSignal, onLine?: (line: StageLine, index: number) => void): Promise<StageScript>`.
  - `stageScriptProblems(lines, votes): string[]`.
  - `export const STAGE_WORDS = [60, 160] as const`.

**What the call asks for (plain English):**
- The scene: the contestant has just sung up to the end of the first chorus. The four judges give their comments and
  vote, as in today's verdicts scene text: one judge leads the critique, others react, Ice starts the vote round, each
  judge says yes or no in their own manner, and Ice votes last.
- The voice: the judges' profiles, how they play together, the song facts and the votes.
- The answer: JSON `{"lines":[{"speaker":"Ice|Nicky|Love|Bob","text","delivery","gesture","vote":"yes|no" (only on a
  judge's vote line)}]}`.

**The checks (`stageScriptProblems`):**
- Speakers are judges only, and every judge speaks.
- Each judge has exactly one vote line, it matches `votes`, and its text contains the vote word.
- Ice speaks before the first other vote, and Ice's vote line is the last line.
- Gestures come from `GESTURES`. Total words fall within `STAGE_WORDS`.
- One correction: the problems go back once, the whole script is written again, and a second failure throws, quoting
  both answers. This is the existing writer's rule.

**Streaming:**
- Parse complete line objects out of the streamed text as they close. Use a partial-JSON scan like `draftSections` in
  lyricsFirst.ts.
- Call `onLine` for each line of the first answer only once the answer passes its checks. Calling it as lines arrive
  is left to stage B.
- A chat without `stream` throws `"casting writer: the chat model cannot stream"`.

- [ ] **Step 1: Write the failing tests**
  - `writes a stage script in one call`: the fake streams a valid 9-line answer. Expect `chat.stream` called once and 9
    lines, Ice's vote last.
  - `rewrites once when a judge does not vote`: the first answer has no Love vote line. Expect a second call whose
    messages name "Love" and "vote", and the script from the second answer.
  - `fails after a second bad answer` quoting both.
  - `rejects a vote against the drawn votes`: Bob says yes when he votes no.
  - `rejects a narrator or singer line`.
  - `a stream cut mid-line throws` (no `[DONE]`): the fake rejects. Expect a throw and onLine never called with a half line.
  - `storedCastingScript reads a stage script and an old director script` (existing fixture).
- [ ] **Step 2: Run** `pnpm -C apps/brain vitest run test/casting-stage-writer.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** stageWriter.ts and the writer.ts union.
- [ ] **Step 4: Run** the new spec, plus `casting-writer.spec.ts` and `casting-script.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(casting): the stage script, written by one streamed call`.

### Task 3: Brain — the stage timeline and its soundtrack mix

**Files:**
- Modify: `apps/brain/src/casting/timeline.ts`. Add `layOutStage`. `CastingTimeline` becomes
  `ShowTimeline | StageTimeline`. `storedCastingTimeline` reads both.
- Modify: `apps/brain/src/casting/mix.ts`. Add `mixStageSoundtrack`.
- Modify: `apps/brain/src/casting/voices.ts`. `lineVoices` takes `singer: Voice | null`, and a singer line with null
  throws.
- Test: `apps/brain/test/casting-stage-timeline.spec.ts`, plus a case in `casting-soundtrack.spec.ts`.

**Interfaces:**
- Consumes: `StageScript` and `scriptScenes` (Task 2), `performanceCut`.
- Produces:
  - `layOutStage({ script: StageScript, spoken, sections, exportSeconds, binSeconds, scriptTaskId }): StageTimeline`.
    - The segments are `performance` [0, PERFORMANCE_LEAD + cut.seconds + PERFORMANCE_FADE], then `judges`.
    - The judges segment starts when the performance ends (the song's 3 s fade done). Its first line starts
      `PANEL_ENTRY = 4` s later: the applause plays alone while the panels fly in (Task 5). Lines are spaced by TALK_GAP
      and OVERLAP as in `layOut`, and the segment ends `JUDGES_TAIL = 3` s after the last line.
    - `applauseStartSeconds` is where the song starts to fade, as today, so the applause rises under the fade.
    - `votesAt[judge]` is the start of that judge's vote line.
    - `applauseStartSeconds` and `finalApplauseStartSeconds` are as in `layOut`.
    - There is no `doorMusic` and no plan.
  - `mixStageSoundtrack(timeline: StageTimeline, files: { lines, gains, song, applause, applauseGain, finalApplause, finalApplauseGain, verdictBed, bedGain }, outPath, ffmpegBin): void`.
    - It mixes the recut song, the applause, the verdict bed under the judges, the lines and the final applause.
    - There is no poised, entrance, talk bed or outro.

- [ ] **Step 1: Write the failing tests**
  - `stage timeline: performance at 0, judges after`. Expect segment kinds, `performance.videoStartSeconds ===
    PERFORMANCE_LEAD`, line order, and each `votesAt` equal to its vote line's start.
  - `stage timeline: first chorus past the export throws` (the existing message).
  - `stored timeline round-trips`: `storedCastingTimeline(layOutStage(...))` deep-equals the input, and an old show
    timeline fixture still reads.
  - `mixStageSoundtrack builds one WAV as long as the timeline`, with a stub ffmpeg as in the existing soundtrack spec.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Share the line-spacing loop with `layOut`: extract `spaceLines(...)` rather than copying it.
- [ ] **Step 4: Run** the new spec, `casting-soundtrack.spec.ts` and `casting-performance-cut.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(casting): the stage timeline and its soundtrack`.

### Task 4: Brain — castings use the stage format

**Files:**
- Modify: `apps/brain/src/tasks/tasks.ts`
  - The castingScript run (around :1876) calls `writeStageScript`. There is no director call. The steps are a single
    step, `{id:'judges', label:'Writing the judges\' comments'}`, with the line count as text.
  - The castingSoundtrack run (around :1656):
    - For a stage script: `lineVoices(script, null, ...)`, then `layOutStage`, then `mixStageSoundtrack`.
    - For an old show script: unchanged.
  - `CastingSoundtrackOptionsSchema.singerVoice` is optional. It is required, and checked, only when the script is a
    show script.
  - The submit path's speaking-voice check (`castingSoundtrackNeeds`, around :805) is dropped for stage castings.
- Modify: `apps/brain/src/casting/talent.ts`. `voicing` counts the stage script's lines. Nothing else changes.
- Modify: `apps/brain/src/casting/video.ts`. `castingVideoInput` passes a stage timeline through to the engine schema.
- Test: `apps/brain/test/casting-script.spec.ts`, `casting-soundtrack.spec.ts`, `casting-live.spec.ts` (new cases).

**Interfaces:**
- Consumes: Tasks 2 and 3.
- Produces: a finished castingScript task's result is a `StageScript`. A finished castingSoundtrack's result is a
  `StageTimeline` plus `music`. `liveCasting` returns a manifest whose props carry `timeline.format === 'stage'`.

- [ ] **Step 1: Write the failing tests**
  - `a new casting script is a stage script written in one call`.
  - `a stage soundtrack needs no singer voice`: start it without `singerVoice` and it succeeds.
  - `an old show casting still makes its soundtrack and live manifest`, from an existing fixture.
  - `live manifest for a stage casting` parses through the engine's `CastingVideoInputSchema`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three specs and `test/tasks.spec.ts`. Expected: PASS. `pnpm -C apps/brain exec tsc --noEmit`
  is clean.
- [ ] **Step 5: Commit** `feat(casting): new castings are the song then the judges' comments`.

### Task 5: Engine — the judges' panel scene

**Files:**
- Create: `~/apps/casperaki-video-live/src/casting/sets/JudgesPanel.tsx`. It draws the four judge VRMs placed on a
  2×2 grid in front of a plain dark backdrop, with fixed studio lights that are always mounted. Strength is 0 outside the
  panel, so the light count never changes.
- Create: `~/apps/casperaki-video-live/src/casting/panel.ts`. It holds the pure layout and timing.
- Modify: `src/casting/CastingVideo.tsx`, `shots.ts`, `people.ts`, `route.ts`.
  - For `format === 'stage'`, the performance plays as today: the stage set, the singer, the crowd and the judges at
    the desk.
  - Then a single shot with `place: 'panel'` and the panel camera.
  - Every backstage, door and meeting lookup is guarded by format, and none runs for a stage timeline.
- Modify: `src/shared/overlayDraw.ts`. Add `judgesPanelLayer(input)`.
- Test: `test/casting-panel.test.ts`, `test/casting-shots.test.ts` (a stage case).

**Interfaces:**
- Consumes: `StageTimeline` (Task 1). The existing `lineMouth`, `blinkAt`, `judgeLooksAt`/`lookAngles`, the judgeIdle
  and judgeTalk clips, `SEATS`, and `JUDGE_HEAD`.
- Produces:
  - `PANEL_ORDER = ['ice','nicky','love','bob']` (top left, top right, bottom left, bottom right).
  - `panelCells(width, height): Record<JudgeId, {x, y, w, h}>` gives the overlay rectangles. The 3D positions come from
    the same cells, so each head sits centred in its window.
  - `speakingAt(timeline, t): JudgeId | null`.
  - `votesShownAt(timeline, t): Partial<Record<JudgeId, Vote>>`: a vote shows from `votesAt[judge]` on.
  - `judgesPanelLayer(input): OverlayLayer`.
    - It draws each window's frame and name.
    - The speaking judge's frame is highlighted.
    - Each shown vote appears as a badge next to its window: ✔ YES or ✘ NO.
    - Once all four votes are shown, the tally appears centred, e.g. "3 YES · 1 NO, through" or "not this time".
- The entrance (owner 2026-12-06: "the performance fades, we hear applause, and then the four judge panels fly in"):
  - Over the song's last 3 s (its fade), the picture fades to the panel's dark backdrop.
  - Then the four windows fly in one after another (`PANEL_ORDER`, 0.3 s apart), each from its own nearest edge, landing
    with a small overshoot in about 0.7 s. The 3D judge and the 2D frame move together: `panelCellsAt(width, height,
    t, timeline)` gives each cell's rectangle at time t (off-screen before its entry, settled after).
  - All four have landed about 1 s before the first line (PANEL_ENTRY = 4 s, Task 3).
- The look:
  - The judges look at the camera while speaking. Otherwise they glance towards the speaker's cell.
  - They blink, and while talking they move slightly with the judgeTalk clip.

- [ ] **Step 1: Write the failing tests**
  - `panelCells` tiles the frame 2×2 with no overlap, in both orientations.
  - `panelCellsAt` puts every cell fully off-screen before the judges segment starts, has them land in PANEL_ORDER
    0.3 s apart, and equals `panelCells` from 1 s before the first line on.
  - `speakingAt` returns the speaker of the line covering t, and null in a gap.
  - `votesShownAt` is empty before the first vote and has all four after the last.
  - `planCastingShots` for a stage timeline gives performance shots covering the performance segment, then one panel shot
    to the end, and does not throw for a missing backstage or door.
  - `people` functions for a stage timeline do not throw (judgesClapUntil, standingSeconds).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the new tests, then the casting-*, live-* and fast-* tests. Expected: PASS. `pnpm typecheck` is
  clean, and `pnpm check:live` passes.
- [ ] **Step 5: Look at it.** Render one stage casting's panel through `renderCastingVideo` at preview quality and check
  frames at the panel's start, a speaking moment and after the last vote. Give the owner scp lines for the stills, e.g.
  `scp roli79@datigator:~/casperaki-data/review-shots/stage-panel-*.png ~/Downloads/`.
- [ ] **Step 6: Commit and push to main** `feat(casting): the judges' panel (four windows, votes beside them)`. Then fast-forward
  main.

### Task 6: Pin the engine and check it live

**Files:**
- Modify: `apps/brain/package.json` and `apps/web/package.json`. Set the `@casperaki/video` pin to the new main commit,
  then `pnpm install`.
- Modify: `apps/web/src/talent/warmUp.ts`, only if the panel's segment is not warmed by its start and end times. Check
  in Step 2.

- [ ] **Step 1:** Run the brain specs from Task 4 and the web talent tests against the new pin. Expected: PASS.
- [ ] **Step 2:** On a brain started on a **copy** of the database (the live DB re-runs running tasks at boot), make
  one stage casting end to end from 1 in 360 and play it in a headless browser. Record:
  - the script time, the voices time and the soundtrack time (task steps);
  - the time from Play to the first frame;
  - the frame rate through the performance and the panel;
  - any freeze at the switch from the performance to the panel.
- [ ] **Step 3:** Update the memory `casting-mode` and the Agent Notes casting page with the new format and the
  measured times.
- [ ] **Step 4: Commit** the pins. Push, and tell the owner to run `./deploy/datigator/deploy.sh`.
