# Casting: Play at Once Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A submitted casting plays as soon as its song is ready. The judges' part is prepared during the song and
joins the running show.

**Architecture:**
- At submit, a new `castingPerformance` task makes the performance piece and stands beside the `castingScript` task.
- The soundtrack task, after the script, voices the lines and mixes the judges piece. It also mixes the whole
  casting.wav, which the MP4 still needs.
- The brain serves two things: a performance manifest (timeline marked `judgesPending`) and, once ready, a judges'
  part `{timeline, audioUrl}`.
- The engine accepts a judges-pending timeline, and accepts the final timeline mid-show without reloading anything.
- The web player schedules two audio pieces and swaps the timeline when the judges arrive. If they arrive late, it
  holds the panel ("The judges are deliberating…") and shifts the judges' timeline.

**Tech Stack:** TypeScript, zod, vitest; brain task runner and EventHub SSE; engine React Three Fiber live host; Web
Audio in apps/web/src/talent/LiveCastingPlayer.tsx.

**Spec:** docs/superpowers/specs/2026-12-06-casting-play-at-once-design.md

## Global Constraints

- **No fallbacks.** A missing piece or a failed task is shown in words and stops the show. A late judges' part is
  the designed hold, not a fallback.
- **One scene source** for live and the MP4.
- **The MP4 keeps working** from the soundtrack task's casting.wav.
- **Old castings keep working:** show format, and stage castings made before this, which have no performance task.
- **Engine work** goes on casperaki-video branch feat/casting-stage-b, from main 226d06b, in the worktree
  ~/apps/casperaki-video-live. The app pins it by commit.
- **App work** goes on feat/casting-play-now, in its own worktree. Commit only your files, by path.
- **Ship web** only through deploy/datigator/deploy.sh, which the owner runs.
- **Tests:** targeted specs only. The machine may be heavily loaded: use long test timeouts if needed.

## Review Focus

1. **The judges' part arrives after the song ends.** Expected: the hold, then the lines 1 s after arrival, with votes
   on the shifted lines. Tested in Task 4.
2. **The judges' part fails.** Expected: the player shows the task's error and stops. Tested in Task 4.
3. **An old stage casting with no performance task.** Expected: it plays as today, from one soundtrack. Tested in
   Tasks 2 and 4.
4. **Seeking.**
   - Back into the performance after the judges arrived: both pieces restart at the right offsets.
   - Into the judges' part before it arrived: not allowed. The seek bar ends at the performance end until then.
   - Tested in Task 4.
5. **A first export that takes about 29 s.** Expected: the player shows "Preparing the stage…" until the performance
   manifest is ready. Tested in Task 4.

---

### Task 1: Engine — judges-pending timelines and mid-show updates

**Files:**
- Modify: `src/schema/casting.ts`. A stage timeline may carry `judgesPending: true`. In that case:
  - `lines` is empty and there is no `votesAt`.
  - The judges' segment has a nominal end: performance end + PANEL_ENTRY (4 s) + a 30 s hold.
- Modify: `src/casting/panel.ts`, `src/shared/overlayDraw.ts`, `src/casting/CastingVideo.tsx`.
  - On a pending timeline, the windows fly in, the judges idle and glance at each other, and the overlay shows the
    caption "The judges are deliberating…" from the end of the fly-in.
  - The scene keeps its loaded avatars, sets and warmed materials when its `input.timeline` prop changes. Nothing
    that loads assets is keyed on the timeline.
- Create: `shiftJudges(timeline, delaySeconds): CastingTimeline` in `src/casting/panel.ts`. It moves the judges'
  lines, votesAt, finalApplauseStartSeconds, the judges' segment end and durationSeconds by the delay. The performance
  does not move.
- Test: `test/casting-pending.test.ts`.

- [ ] **Step 1: tests**
  - `a judges-pending stage timeline parses, and one with lines is rejected`.
  - `the panel shows the deliberating caption on a pending timeline after the fly-in`, checked through the overlay
    layer's drawn texts.
  - `shiftJudges moves the lines, votesAt and the end by the delay, and leaves the performance`.
  - `the scene's asset loaders are keyed only on people, packs and sets`: a timeline change does not change their
    keys. Assert on the exported key functions, or on the memo dependency lists through a small pure helper.
- [ ] **Step 2: run them, and confirm they fail.**
- [ ] **Step 3: implement.**
- [ ] **Step 4:** run the new test and the casting-*, live-* and fast-* tests. Then run typecheck and
  check-live-bundle, and rebuild dist. Expected: all pass.
- [ ] **Step 5: commit** `feat(casting): judges-pending timelines and timeline updates mid-show`. Push the branch, not
  main.

### Task 2: Brain — the performance task and the two pieces

**Files:**
- Modify: `apps/brain/src/tasks/tasks.ts`.
  - A new task kind, `castingPerformance`, is started in the same submit call as the script, for stage castings. Its
    options are `{scriptTaskId}`.
  - It runs `exportSong`, then `cutSongAudio` to performance.wav, then picks the applause with `pickFor(…,
    scriptTaskId, 'applause')`. It mixes `performance-piece.wav`: the performance audio from 0, plus the applause from
    `applauseStartSeconds` to the performance end.
  - Its result is the pending stage timeline (Task 1's shape) plus `{applause}`.
- Modify: the castingSoundtrack stage path.
  - It reuses the performance task's performance.wav and applause pick. It needs that task done, and throws naming it
    otherwise.
  - It mixes `judges-piece.wav`, starting at the judges' segment start, with the same levels as the whole mix.
  - It still mixes casting.wav for the MP4.
- Modify: `apps/brain/src/casting/mix.ts`. Add `mixPerformancePiece` and `mixJudgesPiece`. They share chains with
  `mixStageSoundtrack`, and nothing is copied.
- Modify: `apps/brain/src/casting/talent.ts`. A casting is playable (`playable: true`) once its performance task is
  done. Old castings are playable when their soundtrack is ready.
- Test: `apps/brain/test/casting-performance.spec.ts`, plus cases in `casting-soundtrack.spec.ts` and the
  talent-api spec.

- [ ] **Step 1: tests**
  - `submit starts the performance task beside the script`.
  - `the performance task makes performance-piece.wav as long as the performance segment, and a pending timeline`.
  - `the soundtrack's judges piece plus the performance piece equal casting.wav`: compare the RMS of the summed pieces
    against casting.wav per 0.5 s window, within 0.5 dB.
  - `the soundtrack task throws naming a missing performance task`.
  - `talent marks a casting playable when its performance is done`.
- [ ] **Step 2: run them, and confirm they fail.**
- [ ] **Step 3: implement.**
- [ ] **Step 4:** run the new and touched specs and casting-stage-*, then `tsc --noEmit`. Expected: all pass.
- [ ] **Step 5: commit** `feat(casting): the performance is made at submit; the judges are a second piece`.

### Task 3: Brain — the two manifests and the judges-ready event

**Files:**
- Modify: `apps/brain/src/routes/casting.ts` and `tasks.ts` `liveCasting`.
  - `GET /api/songs/:id/casting/live` answers once the performance task is done. It returns a manifest whose
    timeline is pending and whose `audioUrl` is the performance piece's MP3. It stages every file of the scene,
    judges included.
  - Old castings with no performance task get today's manifest.
- Create: `GET /api/songs/:id/casting/live/judges`.
  - When the soundtrack task is done: 200 `{timeline, audioUrl, startSeconds}`.
  - While it runs: 202 `{state:'pending'}`.
  - When it failed: 409 `{message}`, the task's own error.
- Modify: `apps/brain/src/events.ts`. Add `{type:'castingJudges', songId, state:'ready'|'failed'}`, published when
  the soundtrack task of a stage casting finishes.
- Modify: the web `apps/web/src/api/liveCasting.ts` types and `useBrainEvents`, as the lyricsDraft pattern does.
- Test: `apps/brain/test/casting-live.spec.ts`.

- [ ] **Step 1: tests**
  - `the performance manifest is served before the script is written`.
  - `judges endpoint: pending, then ready with the final timeline and the judges MP3, then failed with the task's error`.
  - `the castingJudges event is published on finish`.
  - `an old casting still gets one manifest`.
- [ ] **Step 2: run them, and confirm they fail.**
- [ ] **Step 3: implement.**
- [ ] **Step 4: run** the specs and tsc. Expected: all pass.
- [ ] **Step 5: commit** `feat(casting): the live player gets the performance first and the judges when ready`.

### Task 4: Web — the player plays at once

**Files:**
- Modify: `apps/web/src/talent/LiveCastingPlayer.tsx`. The player holds two buffers.
  - The performance buffer is scheduled from 0.
  - The judges buffer is scheduled at `startSeconds + delay` when it arrives.
  - Play, seek and pause restart both sources at the right offsets.
  - The seek bar ends at the performance end until the judges arrive.
  - When the judges arrive, the player passes `shiftJudges(final, delay)` to the scene. The delay is 0 if they arrive
    before the panel's first line would start; otherwise it is the time past that point plus 1 s.
  - Late hold: after the performance piece, the player plays the verdict bed, looped quietly, until the judges arrive.
    The brain serves the bed file through the manifest.
- Create: `apps/web/src/talent/judgesTiming.ts`. It holds `judgesDelay(arrivedAtShowSeconds, firstLineSeconds): number`
  and the scheduling maths, as pure functions.
- Modify: `LiveCastingPage.tsx`, `NewCastingPage.tsx` and `TalentPage.tsx`.
  - After submit, the user goes to the player, which shows "Preparing the stage…" until the manifest answers.
  - A playable casting links to the player.
  - The judges' part is fetched on the `castingJudges` event, and once on load.
  - A failed judges' part shows its message and stops the show.
- Modify: `warmUp.ts`. Warm the pending panel, and warm the final timeline's start when it arrives.
- Test: `apps/web/test/judges-timing.test.ts`, plus cases in the live-player tests.

- [ ] **Step 1: tests**
  - `judgesDelay`: 0 when early; the gap plus 1 s when late.
  - Scheduling offsets for play and seek before and after arrival.
  - The seek limit before arrival.
  - A failed judges part shows its message.
  - "Preparing the stage…" before the manifest.
- [ ] **Step 2: run them, and confirm they fail.**
- [ ] **Step 3: implement.**
- [ ] **Step 4: run** the web talent and live tests, and typecheck. Expected: all pass.
- [ ] **Step 5: commit** `feat(talent): castings play as soon as the song is ready`.

### Task 5: Pin and measure live

- [ ] **Pin:** push the engine branch and pin its commit in both apps' package.json. Run the targeted specs.
- [ ] **Measure:** on a second brain with a copy of the database, as in the stage plan's Task 6, submit one casting
  and record:
  - submit → first sound;
  - submit → judges ready;
  - whether the hold showed;
  - the frame rate, and any stall at the timeline swap.

  Run once with a cached export, and once with a song whose mix changed (a first export).
- [ ] **Update** the memory `realtime-casting` with the stage B result.
- [ ] **Commit.** The controller merges after the final review; the owner deploys.
