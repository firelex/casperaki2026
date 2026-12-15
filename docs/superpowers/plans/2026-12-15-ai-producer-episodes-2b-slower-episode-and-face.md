# AI producer episodes 2b: a slower episode 1, every step shown, and the face — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Act on the owner's notes on the episode-1 draft: a slower cut, a listen after every audible change, Write
lyrics and Sing shown, real tries including moving notes, and Deejay One's animated face in the corner.

**Architecture:** The cut (`apps/producer/src/edit.ts`) and the player's pace change; a new `move_note` tool goes
through the whole chain (brain assistant tool and dry run, Studio click path, player); the route planner adds Write
lyrics and Sing before Bring in; the desk's budget and persona follow the new rules; the renderer overlays a face video
made by SoulX-FlashHead from the episode's narration track.

**Tech Stack:** TypeScript (pnpm monorepo, vitest, Playwright), ffmpeg, Python venv for FlashHead.

**Spec:** `docs/superpowers/specs/2026-12-14-ai-producer-episodes-design.md`, especially "Addendum 2026-12-15 (b)".

## Global Constraints

- Branch `feat/ai-producer`, worktree `/home/roli79/apps/casperaki-producer`. Never touch `/home/roli79/apps/casperaki`.
- No fallbacks, no silent catches: fail loud with a message naming what was wrong.
- Targeted tests only (the files your task touches); never a whole suite.
- No vite build in the shared tree; the test brain (`apps/producer/scripts/test-brain.sh`) builds its own dist. After
  it runs, restore `apps/web/tsconfig.tsbuildinfo` (`git checkout apps/web/tsconfig.tsbuildinfo`).
- Nothing on the GPU and no test-brain start until the controller says the machine is free (the owner has another
  agent working); tasks that need them say so.
- Episode length: at most 900 s (aim 720-840 s).
- Sped-up runs: first 8 s at real speed, the rest at most 16x, the speed on screen.
- Listen: at most 20 s of a listen is shown.
- Budget: 2200 words, 24 listens; at most 40 words a line.
- Face: SoulX-FlashHead Pro, `/mnt/d/apps/soulx-avatar`, venv `/home/roli79/.venvs/soulx-avatar`, portrait
  `avatars/a-439478ca4c06.png` (singers/demo-user), box 380x380 at (1500, 660).
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; push after each task.

## Review Focus

- A sped-up run shorter than 8 s + one frame: shown whole at real speed, no 1x/16x split with an empty half.
- A run so long that 16x still lasts over 60 s: allowed (no throw), label shows 16x; the 900 s episode cap throws.
- `move_note` on a note that is not there, or onto a place another note covers: a typed refusal before any click.
- Write lyrics / Sing in the route while their jobs are still running: the next step waits for the job to finish
  (Bring in must not race a running Sing).
- Face video shorter or longer than the cut by a frame or two: the overlay must still cover the whole episode (the
  face's last frame held), and a face run that fails throws instead of rendering without a face.

---

### Task 1: Pacing of the cut and the player

**Files:**
- Modify: `apps/producer/src/edit.ts`, `apps/producer/src/player.ts`
- Test: `apps/producer/src/edit.test.ts`, `apps/producer/src/player.test.ts`

**Interfaces:**
- Produces: `REAL_LEAD_S = 8`, `FAST_MAX_SPEED = 16`, `NARRATION_GAP_S = 0.5`, `DEFAULT_MAX_S = 900` exported from
  `edit.ts`. A sped-up run becomes two clips: its first `REAL_LEAD_S` at speed 1 (music off, no label), then the rest at
  `min(16, ceil(rest / FAST_TARGET_S))` with the label.

- [ ] **Step 1: Failing tests in `edit.test.ts`:**
  - `a long silent run shows its first 8 s at real speed, then the rest sped up`: a 200 s silent click run → clip 1
    speed 1, 8 s, no label; clip 2 speed `ceil(192/15)` = 13, label "13×".
  - `the speed is capped at 16x and a longer run is allowed`: a 774 s run → clip 2 speed 16, lasts (774-8)/16 s, no throw.
  - `a silent run just over 20 s still gets its real-speed lead`: 25 s → 8 s at 1x, then 17 s at 2x.
  - `narration lines get a breath`: two lines over one action start 0.5 s apart after the first ends.
  - `an episode over 900 s throws` and one at 850 s passes.
- [ ] **Step 2:** Run `pnpm -C apps/producer exec vitest run src/edit.test.ts` — the new tests fail.
- [ ] **Step 3:** Implement in `edit.ts`; update the header comment's rules to match.
- [ ] **Step 4:** In `player.ts` slow the hand: `MOVE_POINT_MS` 14 → 24, `AFTER_CLICK_MS` 250 → 600, keys 90-160 ms.
  Update any `player.test.ts` expectation on these constants.
- [ ] **Step 5:** Run both test files — pass. Commit `feat(producer): slower episodes: real-speed lead into sped-up runs, 16x cap, unhurried cursor`.

### Task 2: Move a note (`move_note`)

**Files:**
- Modify: `apps/brain/src/assistant/tools.ts` (+ its tests), `apps/web/src/producer/clickPaths.ts`,
  `apps/web/src/producer/clickPaths.test.ts`, `apps/producer/src/partNotes.live.test.ts` or `player.live.test.ts`
- Read first: `draw_notes` and `delete_notes` (tool and click path), `movePartNote` in `apps/web/src/api/tracks.ts` and
  `TimelineView.tsx` (`part.onMove`), how a press on an existing note in the piano roll drags it.

**Interfaces:**
- Produces: tool `move_note` with args
  `{ track: string; section: string; from: { start: number; midi: number }; to: { start: number; duration: number; midi: number } }`,
  the same written-out-part rules and refusals as `draw_notes` (walk/arp/strum parts refused; no such note → refusal
  naming the track, section, beat and pitch; target covered by another note → refusal). One `movePartNote` edit.
- Click path `move_note`: open the clip as `draw_notes` does, set the grid, then one `dragInRoll` from the note's middle
  to the target's middle (on the grid), or, off the grid, click the note and type Start, Length and Pitch in the note
  fields and press Enter. `how`: "Open the track's clip in the section, then drag the note to its new place in the piano
  roll (or click it and type its Start, Length and Pitch in the note fields); press Escape to close." Check `'exact'`.

- [ ] **Step 1:** Failing brain tool tests: moves a note (pitch and time), refuses a missing note, refuses a covered target.
- [ ] **Step 2:** Failing click-path tests: on-grid → open, grid, one drag; off-grid → click + typed fields + Enter;
  missing note throws.
- [ ] **Step 3:** Implement; run the touched test files; they pass.
- [ ] **Step 4:** A live player test (skipped unless the live-test env is set, like the existing ones) that moves one
  note on a seeded song and compares the page's song with the dry run. Run it only when the controller says the
  machine is free; otherwise report it as not run.
- [ ] **Step 5:** Commit `feat(producer): move_note, drag a note in the piano roll`.

### Task 3: The desk follows the new rules

**Files:**
- Modify: `apps/producer/src/persona.ts`, `apps/producer/src/desk.ts` (+ `desk.test.ts`, persona tests if any)

**Interfaces:**
- Produces: `BUDGET = { words: 2200, listens: 24 }`. Desk `GET /status` gains `unheard: string[]` — the audible tools
  done since the last listen (every click-path tool except play, stop, loop_section, save, pro_mode, export_audio,
  finish). A listen clears it.

- [ ] **Step 1:** Failing desk tests: after `change_sound` status shows `unheard: ['change_sound']`; after a listen it is
  empty; `save` alone adds nothing; the budget numbers.
- [ ] **Step 2:** Implement. Persona prompt changes (plain English):
  - replace "How to listen" with: after every change viewers could hear, play the changed stretch with listen (8 to 12
    seconds for a quick check) and react to it before the next kind of change; edits that belong together share one
    listen; the session's status lists the changes not yet heard.
  - add: you may try things you then decide against — audition another sound and put the old one back, move a note and
    move it again until it sits right, hear a melody twice before choosing — and say so as a producer would ("hmm,
    maybe that's better… not sure, let's try again", "for now I'll go with this, I like it"); every try must be put
    back, since the saved song must match the finished song.
  - replace the vocals line with: Write lyrics and the chorus Sing are done live on screen; read a line or two of the
    new words aloud, listen to the new chorus take, then bring in the lyrics and takes you kept for this song and say
    why you kept them.
  - the long-run line: say what you are about to do before a long run; its first seconds are shown at real speed.
- [ ] **Step 3:** Run the touched tests; pass. Commit `feat(producer): desk budget and persona for listening after every change, tries, live lyrics`.

### Task 4: Write lyrics and Sing in the route

**Files:**
- Modify: `apps/producer/src/route/plan.ts` (`vocalSteps`), `apps/producer/src/route/check.ts`,
  `apps/producer/src/route/rehearse.ts` (+ `plan.test.ts`, check/rehearse tests)

**Interfaces:**
- Consumes: click paths `write_lyrics` (`{ sectionKinds?, about? }`) and `sing` (`{ sections, singerId }`), both
  checked as `jobQueued`.
- Produces: when the vocals differ, `vocalSteps` returns, in order: `write_lyrics` (`{}`; why: the melody is set, so
  words next), `sing` (`{ sections: [the finished song's first chorus], singerId: the singer of the finished song's
  chorus take }`; why: hear how the new words sing), then `bring_in_from_song` (why: the lyrics and takes kept for this
  song). All three `show: 'full'`. A song whose finished chorus has no take throws naming the section.
- The route check and the rehearsal treat a job step as done when its job finishes (poll the song's jobs; a failed job
  throws with its error), and plan the next step on the song after the job.

- [ ] **Step 1:** Failing `plan.test.ts` tests for the three vocal steps, their order and args, and the throw.
- [ ] **Step 2:** Implement planner; run its tests; pass.
- [ ] **Step 3:** Check/rehearse job waiting, with unit tests where they have them.
- [ ] **Step 4 (needs the machine free):** Rebuild `route.json` for episode 1 and run the full rehearsal on the test
  brain: 0 left, the final diff 0 differences (Bring in must replace the new lyrics and the new chorus take). Report
  the counts. If the controller has not freed the machine, stop after Step 3 and report.
- [ ] **Step 5:** Commit `feat(producer): the route writes lyrics and sings the chorus on screen before bringing in the kept takes`.

### Task 5: Deejay One's face

**Files:**
- Create: `apps/producer/src/face.ts`, `apps/producer/scripts/flashhead.sh`
- Modify: `apps/producer/src/render.ts`, the cut CLI (+ `render.test.ts`, new `face.test.ts`)
- Read first: the face test scripts in `/tmp/claude-1000/s/432658872461/scratchpad/face-test/scripts/`
  (`run_flashhead.sh`, `composite.sh`) and the Agent Notes page "Talking heads: Casperaki Deejay One face test".

**Interfaces:**
- Produces: `narrationTrack(plan: EditPlan, voiceDir: string, out: string): Promise<void>` — a 16 kHz mono WAV as long
  as the episode with each narration line at its video time and silence between. `renderFace(wav, out)` runs
  `scripts/flashhead.sh pro <wav> <out>` (portrait at 512 px from the avatar file; HF token read from the file
  `~/.cache/huggingface/token` inside the script, never logged). `renderEpisode` takes `face?: string`: overlays it
  in `avatarBox` (scaled 376, 2 px frame 0x3a3d48, last frame held to the end); a face shorter than the episode by more
  than 1 s throws.
- The cut CLI gets `--face`: builds the track, renders the face, then the episode with it.

- [ ] **Step 1:** Failing tests: `narrationTrack` places lines at their `atS` (sample-exact at 16 kHz) and pads to the
  episode length; `renderEpisode` with a face builds the overlay filter (string test, as render.test.ts does); a short
  face throws.
- [ ] **Step 2:** Implement; run the touched tests; pass.
- [ ] **Step 3 (needs the machine free):** Render a 20 s face from two narration lines and composite it; report the
  file. Commit `feat(producer): Deejay One's face in the corner (FlashHead Pro from the narration)`.

### After the tasks (controller, not a subagent)

Record take 3 of episode 1 as the producer (listen after every audible change, the tries, a moved note), cut it with
`--face`, check length (720-900 s) and sample frames, and give the owner the scp line.
