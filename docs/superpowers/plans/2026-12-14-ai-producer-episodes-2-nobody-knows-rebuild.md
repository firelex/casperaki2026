# AI Producer Episodes, Plan 2: Rebuilding Nobody Knows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deejay One rebuilds the approved song "Nobody knows" in the Studio, from today's New song with its seed to the
finished song, by real clicks that land exactly on it, recorded and cut into the first episode.

**Architecture:** Plan 1 built the pieces: the Studio bridge, recorder, click paths and player, the brain's producer
routes, `performTool`, the desk and the cut. This plan adds the Studio controls the route needs (note editing on any
melodic track, copying a part to another section, a snare-roll editor, drum hits for chosen bars, bringing material in
from a saved song), gives every control the route uses an assistant tool and a click path, then adds a route planner
that charts the steps from the template to the finished song and proves on the test brain that they land exactly.
The last task points the desk at the route and records the episode.

**Tech Stack:** TypeScript; packages/arrangement + packages/song-edit (song edits), apps/brain (express, vitest),
apps/web (React Studio, vitest), apps/producer (Node, puppeteer-core, vitest).

**Spec:** `docs/superpowers/specs/2026-12-14-ai-producer-episodes-design.md`, especially "Addendum 2026-12-14: episodes
rebuild approved songs". Facts about the song: `.superpowers/sdd/2026-12-14-ai-producer-episodes-1-first-episode/route-analysis.md`
(sections "Nobody knows" and "Plan facts"); scratch scripts that reproduce them:
`/tmp/claude-1000/s/432658872461/scratchpad/route-analysis/` (`nk.sim.fresh.json` = the route song, `drums.mjs`, `vocals.mjs`).

## Global Constraints

- Owner's decision 2026-12-14: the drop riff and every other difference are reached with real Studio controls ("We need
  to add this functionality, including tools and screensharing"): each new control gets a Studio UI, an assistant tool in
  `apps/brain/src/assistant/tools.ts` and a producer click path in `apps/web/src/producer/clickPaths.ts`.
- The song: project `bedec9e1c9f98954` "Nobody knows" (owner `demo-user`), genre `edm`, key `Eb`, 128 bpm, seed
  `seed-ieawq1`. Never write to it: the route builds a new project from New song.
- Exactness: after the route, the page song equals the finished song in everything except `generator` (its params record
  a different edit history) and artifact order; the mix (`projects.mix_overrides`) equals too. Anything left over fails
  the route check by name.
- Every new song edit goes through the existing paths: arrangement/song-edit functions → the brain's
  `POST` track-edit route (`apps/brain/src/routes/tracks.ts` op kinds) or a song-edit `EditAction`, the same path the
  Studio's other edits use. The dry run (`/api/producer/tool`) and the clicks must reach the same function.
- New controls are for everyone (students included), not producer-only, and look like the Studio's other controls
  (`@teamsuzie/ui` primitives where the Studio uses them).
- Click targets carry `data-producer` (and `data-producer-key` for repeated ones); labels never change what a user sees.
- Bringing material in from a saved song copies artifacts by reference (same `vocal-take:<sha256>` uri); no audio is
  re-encoded or re-levelled.
- Fail loud: no silent catch, no default that hides a missing value; errors name what was missing.
- Work in the worktree `/home/roli79/apps/casperaki-producer` (branch `feat/ai-producer`); live tests use the test brain
  (`apps/producer/scripts/test-brain.sh`, port 16599, copied songs DB). Never the live brain on 16500, never a vite build
  in `/home/roli79/apps/casperaki`.
- After changing `packages/arrangement/src` run `pnpm -C packages/arrangement build` before brain or web tests.
- Targeted tests only (the brain: `pnpm -C apps/brain exec vitest run <files>`); `test:slow` is not needed.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; `git add <files> && git commit` in one command.

## Review Focus

1. A note drawn on a track whose section has no part yet (`instruments[track]` false): the user expects the clip to
   appear with that note, not an error — Task 2 tests it.
2. Copying a part onto a section that is longer or shorter than the source: expected to copy whole bars up to the
   shorter length and say so, never to write bars past the section's end — Task 3 tests both.
3. Bringing in vocals after the melody differs from the source song's: the takes would not fit; expected to refuse
   naming the sections whose melody differs, not to bring in stale takes — Task 5 tests it.
4. A roll edited in a section that has no snare roll: expected to refuse with the section's name — Task 4 tests it.
5. The route check run twice on the same template: expected the same steps both times (deterministic), since the
   episode is planned from it — Task 7 tests it.

---

### Task 1: Click paths for the existing controls the route uses

**Files:**
- Modify: `apps/web/src/producer/clickPaths.ts` (+ its test), `apps/producer/src/player.ts` (+ test)
- Modify (labels only): `apps/web/src/editor/GenerateDialog.tsx`, `apps/web/src/editor/TimelineView.tsx`,
  `apps/web/src/editor/sequencer/ClipDetail.tsx`, `sequencer/TransitionsWindow.tsx`, `sequencer/TrackDialogs.tsx`,
  `sequencer/VocalSwitches.tsx`, `sequencer/VocalFxWindow.tsx`, the device window (`DevicePanel`/`ProParams`)
- Modify: `apps/brain/src/assistant/tools.ts` (+ `apps/brain/test/assistant-tools*.spec.ts`), then regenerate
  `assistantTools.json` with `pnpm -C apps/brain producer:tools`

**Interfaces:**
- Consumes: `Step`, `ClickPath`, `CLICK_PATHS`, `perform(studio, steps, log, tool)` from Plan 1.
- Produces: two new `Step` kinds, `{ kind: 'select'; target: Target; value: string }` (sets a native `<select>` and fires
  its change event) and `{ kind: 'press'; target: Target; key: string; times?: number }` (keyboard presses on a focused
  element). New assistant tools (each calls the same function as its Studio control):
  `write_melody {}`, `new_melody { section: string }`, `set_tightening { on: boolean }`,
  `set_vocal_fx { id: string; decision: 'approve' | 'unapprove' | 'mute' | 'unmute' | 'reject' }`.
  Click paths for: `new_song` (now with seed, key and tempo), `write_melody`, `new_melody`, `set_drum_hits`,
  `set_transition`, `add_track` (sound "Let Casperaki choose" or a named sound), `set_tightening`, `set_vocal_fx`,
  `set_bus_setting`.

- [ ] **Step 1: Write the failing tests**
  - `clickPaths.test.ts`: `new_song` with `{ genre: 'edm', key: 'Eb', bpm: 128, seed: 'seed-ieawq1' }` opens "More
    options", types the seed, selects `Eb`, and presses ArrowRight once on the tempo slider (127 → 128); a bpm the
    slider cannot reach (124 for Dance, range 125–138) throws naming the range. One test per other new path asserting its
    step targets.
  - `player.test.ts`: `select` sets the value and the change handler sees it; `press` with `times: 3` presses three
    times; a `select` value not among the options throws naming the options.
  - Brain: each new tool's dry run returns the same song as the Studio function on a fixture song
    (`write_melody` on a song with an empty Vocal track; `new_melody` on `verse`; `set_tightening` false;
    `set_vocal_fx` approve on a fixture vocal-fx artifact; an unknown fx id → `ToolError` naming it).
- [ ] **Step 2: Run them to see them fail** — `pnpm -C apps/web exec vitest run src/producer`, `pnpm -C apps/producer test`,
  `pnpm -C apps/brain exec vitest run test/assistant-tools.spec.ts` (or the file holding tool tests). Expected: FAIL.
- [ ] **Step 3: Implement** the step kinds, the labels, the tools and the click paths. The tempo path computes the number of
  ArrowRight/ArrowLeft presses from the slider's current value (read from the snapshot or the element), not a constant.
  Exact checks: `write_melody`, `new_melody`, `set_drum_hits`, `set_transition`, `add_track`, `set_tightening`,
  `set_vocal_fx` are `exact`; `set_bus_setting` is a function check on the mix in the snapshot (extend
  `ProducerSnapshot` with the mix values it needs, and its test).
- [ ] **Step 4: Run the tests** (same commands) — PASS; then `pnpm -C apps/producer test:live` for the player live test
  extended with one `new_song` run on the test brain that ends on a song whose key is `Eb`, bpm 128, seed `seed-ieawq1`.
- [ ] **Step 5: Commit.**

### Task 2: Notes on any melodic track (draw, move, delete)

**Files:**
- Create: `packages/arrangement/src/edits/part-notes.ts` (+ `packages/arrangement/test/part-notes.test.ts`)
- Modify: `packages/arrangement/src/index.ts` (export), `apps/brain/src/routes/tracks.ts` (op kinds),
  `apps/web/src/editor/sequencer/ClipDetail.tsx` (the piano roll for non-lead melodic tracks), the TimelineView wiring,
  `apps/brain/src/assistant/tools.ts`, `apps/web/src/producer/clickPaths.ts` (+ tests)

**Interfaces:**
- Produces (arrangement): `addPartNote(song, { track, section, start, duration, midi }): Song`,
  `deletePartNotes(song, { track, section, starts: number[], midis: number[] }): Song`,
  `movePartNote(song, { track, section, start, midi, to: { start, duration, midi } }): Song`. Times in beats from the
  section's start; a note is identified by (start, midi). The edit writes the section's part as explicit bars
  (`arrangement[section].overrides[track].bars`, notes keyed by beat, `type: 'note'`, absolute `note`), the same shape
  the Synths parts use, and sets `instruments[track] = true` when needed.
- Brain op kinds: `{ kind: 'addPartNote', track, section, start, duration, midi }`, `{ kind: 'deletePartNotes', track,
  section, starts, midis }`, `{ kind: 'movePartNote', track, section, start, midi, to }`.
- Tools: `draw_notes { track, section, notes: { start, duration, midi }[] }` (one addPartNote per note, in order) and
  `delete_notes { track, section, notes: { start, midi }[] }`. Click paths: open the track's clip in the section, then one
  click-drag in the piano roll per note (draw) or select-and-Delete (delete); piano-roll cells carry
  `data-producer="piano-roll"` and the grid exposes beat/pitch → pixel through the producer bridge so the player can aim.
- Which tracks: every track whose parts are `type: 'note'` (Synths, Keys, Pad, PluckedSynths, Bass, Strings, Brass…), not
  Drums, not the vocal tracks (they keep the existing lead piano roll) and not audio tracks.

- [ ] **Step 1: Failing tests** (arrangement): draw a note into an existing Synths part and read it back; draw into a
  section where `instruments[track]` is false (the clip appears with only that note); delete two notes; move one note in
  time and pitch; a note that would end past the section's end throws naming the section and its length; a drum track
  throws ("Drums take drum hits, not notes"). Brain: each op kind round-trips through the track-edit route. Web:
  `clickPaths` for `draw_notes` and `delete_notes`. Tool dry run of `draw_notes` equals `addPartNote` applied in order.
- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement**, rebuild `packages/arrangement`, then the UI: click-drag on an empty cell draws a note
  (length by the drag), drag a note to move it, select + Delete removes it, matching how the lead piano roll behaves.
- [ ] **Step 4: Run the tests — PASS**; one live player run on the test brain draws two notes on Synths in a section and
  the snapshot song has them.
- [ ] **Step 5: Commit.**

### Task 3: Copy a part to another section

**Files:**
- Create: `packages/arrangement/src/edits/part-copy.ts` (+ test)
- Modify: `apps/brain/src/routes/tracks.ts`, the track/clip context menu in `TimelineView.tsx`, `tools.ts`,
  `clickPaths.ts` (+ tests)

**Interfaces:**
- Produces: `copyPart(song, { track, from, to: string[], bars?: number }): Song` — writes `instruments[track] = true`
  and `overrides[track] = { bars: <the source's first n bars> }` in each target section, n = `bars` or the shorter of the
  two sections. Op kind `{ kind: 'copyPart', track, from, to, bars? }`; tool `copy_part { track, from, to, bars? }`;
  click path: right-click the source clip → "Copy part to…" → tick the target sections → Copy.
- [ ] **Step 1: Failing tests:** copy bridge2's Synths 2 (first 8 bars) into bridge1 of a fixture; source longer than the
  target (copies the target's length); source shorter (copies the source's bars, the rest of the target stays as it was,
  and the summary says how many bars were copied); a track the source section does not play throws naming both.
- [ ] **Steps 2–5:** run (fail), implement, run (pass), commit.

### Task 4: The snare-roll editor

**Files:**
- Modify: `packages/arrangement/src/edits/transitions.ts` (or the file holding `setTransition`/`rollSoundsFor`) (+ test),
  `apps/brain` transitions route, `sequencer/TransitionsWindow.tsx`, `tools.ts`, `clickPaths.ts` (+ tests)

**Interfaces:**
- Produces: `setRoll(song, { section, atBar?: number, lengthInBars?, pattern?: { snareDrum1: string; snareDrum2?: string },
  rise?: { fromVelocity, semitones, toVelocity }, soundId?, soundId2? }): Song` — edits the existing
  `arrangement[section].transitions.edmSnareDrumRoll` (the one at `atBar` when a section has more than one); fields left
  out stay. Patterns are `x`/`0` strings of 32 steps a bar (or the roll's own `stepsPerBar`). Setting `soundId` no longer
  drops `soundId2`. Tool `set_roll` with the same arguments; click path through a "Roll" panel in the transitions window:
  a step grid per snare (one cell per step, `data-producer-key="<snare>:<step>"`), two sound selects, three rise fields
  and a length field.
- [ ] **Step 1: Failing tests:** set both sounds on preChorus1's roll and keep its pattern; set chorus2's pattern and rise
  to the values of the finished song (`route-analysis.md`, Plan facts 4: read them from the finished song's JSON in the
  test fixture); edit the second roll of bridge2 (`atBar: 9`), lengthInBars 2; a section without a roll throws naming
  it; a pattern whose length is not lengthInBars × steps-per-bar throws with both numbers.
- [ ] **Steps 2–5:** run (fail), implement, run (pass), commit.

### Task 5: Drum hits in chosen bars, and bringing material in from a saved song

**Files:**
- Modify: `packages/song-edit/src/index.ts` (`setDrumHit` gains `bars?: number[]`) (+ test), `ClipDetail.tsx` drum grid
  scope ("this bar only" next to "this section" / "every section of its kind"), `tools.ts` (`set_drum_hits` gains
  `bars`), `clickPaths.ts`
- Create: `apps/brain/src/edits/bring-in.ts` (+ `apps/brain/test/bring-in.spec.ts`); modify `tracks.ts` (op kind), the
  Song menu in the Studio (a "Bring in from another song…" dialog), `tools.ts`, `clickPaths.ts`

**Interfaces:**
- `setDrumHit { segments, pitch, step, on, bars? }`: with `bars`, only those bars (1-based) change.
- `bringIn(song, source: Song, { vocals: boolean; userAudio: string[] }): Song` — with `vocals`, copies the source's
  `lyrics`, `lyricRhythms`, `subPhrases`, `sungMelody`, `vocalSendLifts`, `vocalFxRejected` into the generator params,
  regenerates the vocal tracks, and copies the `soulx-vocal` and `vocal-fx` artifacts and `vocals` as they are; with
  `userAudio`, copies those `user-audio` artifacts (by track name) as they are. Refuses, naming the sections, when the
  target's melody (the vocal lane's pitches and rhythm) differs from the source's in a sung section, and when a take
  would not be fresh after the copy (`isTakeFresh`). Op kind `{ kind: 'bringIn', fromProjectId, vocals, userAudio }`
  (the brain loads the source's saved song for the signed-in owner; another owner's project is refused). Tool
  `bring_in_from_song { project: string; vocals: boolean; userAudio: string[] }` (project by title or id among the
  owner's songs); click path through the dialog (a song picker, a "Vocals" tick, one tick per uploaded track).
- [ ] **Step 1: Failing tests:** `setDrumHit` with `bars: [2, 4, 6]` leaves bar 8 alone; `bringIn` on the route song
  (`nk.sim.fresh.json`) from the finished song gives vocal and backing lanes equal to the finished song's and all 10
  takes fresh (copy the two songs into `apps/brain/test/fixtures/` trimmed to what the test needs); bringing in
  "Vocal chops" keeps its uri and `lufs` (−14.5); a target whose chorus melody was changed is refused naming `chorus1`
  and `chorus2`; a project of another owner is refused.
- [ ] **Steps 2–5:** run (fail), implement, run (pass), commit.

### Task 6: Route planner and the exactness check

**Files:**
- Create: `apps/producer/src/route/diff.ts`, `apps/producer/src/route/plan.ts`, `apps/producer/src/route/check.ts`,
  `apps/producer/src/routeCli.ts` (+ `diff.test.ts`, `plan.test.ts`, `route.live.test.ts`); script `route` in
  `apps/producer/package.json`

**Interfaces:**
- `diffSongs(a: Song, b: Song, mixA?, mixB?): Difference[]` — `Difference = { where: string; what: string }` per
  section × track (part bars, clip on/off, muted), per transition, per instrument definition (sound), per artifact (by
  id, order ignored), `vocals`, and the mix; `generator` is ignored.
- `planRoute(template: Song, final: Song, finalProject: { id: string; mix: unknown }): RouteStep[]` with
  `RouteStep = { tool: string; args: Record<string, unknown>; group: 'melody' | 'tracks' | 'parts' | 'drums' |
  'transitions' | 'vocals' | 'mix' | 'finish'; show: 'full' | 'batch'; why: string }`. Order: melody choices
  (`write_melody`, `new_melody`), tracks and sounds, parts (`delete_notes`/`draw_notes`, `copy_part`), drums
  (`set_drum_hits` with bars), transitions and rolls, vocals and uploads (`bring_in_from_song`, last before the mix),
  mix (`set_bus_setting`, `set_track_mix`), then `save`. `show: 'full'` for the first step of each kind and each section
  kind, `batch` for repeats. `why` is one plain sentence on the musical reason (for the producer's narration notes).
  New melody variants come from `final.generator.params.params.melodyVariants`; notes from the part difference (delete
  what the final lacks, draw what the template lacks; a bar range equal to another section's becomes `copy_part`).
- `checkRoute(cfg, projectId): Promise<{ steps: RouteStep[]; left: Difference[] }>` — on the test brain: generate the
  template with the finished song's genre/key/bpm/seed through `/api/songs/generate`, plan, dry-run every step in order
  through `/api/producer/tool` carrying the song forward, and diff the end against the finished song.
- CLI: `pnpm -C apps/producer route -- bedec9e1c9f98954` writes `route.json` (steps) and prints the step count by group
  and every left-over difference; exit code 1 when any is left.
- [ ] **Step 1: Failing tests:** `diffSongs` finds a changed sound, a changed bar, a removed artifact and a mix change and
  ignores `generator` and artifact order; `planRoute` on small fixtures yields the expected tool calls in the expected
  order; planning twice gives deep-equal steps; live (`route.live.test.ts`, TEST_SET=live): `checkRoute` for
  `bedec9e1c9f98954` leaves **no** difference.
- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement.** If the live check leaves a difference no control of Tasks 1–5 can reach, stop and report it
  (BLOCKED) naming the difference; do not add a fallback that copies it.
- [ ] **Step 4: Run — PASS** (unit + live). Put the printed summary in the report.
- [ ] **Step 5: Commit.**

### Task 7: The desk follows the route, and the first episode

**Files:**
- Modify: `apps/producer/src/desk.ts` (from Plan 1 Task 6) and `persona.ts` (+ tests); `apps/producer/README.md`

**Interfaces:**
- Desk: `desk -- start --route <route.json> --brief "<brief>"` loads the steps; `GET /route` returns them with which
  are done; `POST /tool` accepts any tool but the desk records whether it matched the next route step, and `finish`
  refuses while route steps are left or while `checkRoute`'s diff of the page song against the finished song is
  non-empty (naming what is left).
- Persona: the system prompt gains a "Your plan for this session" section listing the steps with their `why`, telling
  the producer to explain what each step does musically and how a viewer would do it, to show `full` steps one by one
  and to do `batch` steps with one line ("I did the same in the other sections"), and to present the vocals as takes it
  recorded and kept earlier. Plain English.
- [ ] **Step 1: Failing tests:** desk refuses `finish` with steps left; a tool off the route is recorded as off-route but
  allowed; the persona text contains every step's `why`.
- [ ] **Step 2–4:** run (fail), implement, run (pass).
- [ ] **Step 5: Run the episode** (the controller drives the desk as Deejay One): `route.json` from Task 6, the brief
  "Show how I made 'Nobody knows', a dance track, from the template to the finished song", then `cut`. Record in the
  report: the episode folder under `~/casperaki-data/producer/`, its length (300–600 s), the narration word count, and an
  scp line with `*` globs for the owner.
- [ ] **Step 6: Commit** the code and README (never the episode media).

### Task 6b: The last controls the route needs (added 2026-12-14 after Task 6's check)

Task 6's live check left one difference (bridge2's end fill, `arrangement.bridge2.fills.Drums.patternEndOfSegment`) and
found two steps whose clicks cannot be exact. This task closes all three so the check leaves nothing.

**Files:** the drum fill edit in packages/song-edit or packages/arrangement (next to `setDrumHit` / `newSectionFill`)
(+ test), apps/brain tracks route op kind, the Drums clip detail in `ClipDetail.tsx` (a "Fill" view of the section's
end fill, same grid style as the drum grid), the Pro device panel, `tools.ts`, `clickPaths.ts` (+ tests),
`apps/producer/src/route/plan.ts` (+ test).

**Interfaces:**
- `setFillHit(song, { section, pitch, step, on })` (or a whole-pattern `setFill(song, { section, pattern })` — pick the
  one the grid naturally sends; the tool is `set_fill_hits { section, hits: { pitch, step, on }[] }`): edits the
  section's drum end-fill pattern (`fills.Drums.patterns.patternEndOfSegment`, x/0 strings per drum part, as stored),
  creating it when the section has none. Refuses a section without drums, a pitch the kit lacks, a step outside the fill.
  Click path: open the Drums clip in the section → "Fill" view → click the cells that differ (keys `fill:<pitch>/<step>`).
- `set_transition` with `soundId` gets a click path (the transitions window's "Sound…" picker for that transition),
  checked `exact`.
- A Pro bus setting can be put back to its standard value by a control for everyone ("Back to standard" on a
  setting that was changed by the starting mix or the user), exact (the standard value from the same table the starting
  mix uses), plus tool `reset_bus_setting { bus, slot, setting }` and its click path. The planner uses it for the kick-bus
  values off the 0.005 slider grid instead of `set_bus_setting`.
- The planner plans the fill edits (group 'drums') and the new steps; the live check (`route.live.test.ts`) leaves no
  difference.

- [ ] **Step 1: Failing tests:** fill edit sets and clears a hit in bridge2's end fill and creates a fill where none
  exists; refusals; brain op round-trip; tool dry run equals the edit; click paths for `set_fill_hits`,
  `set_transition` with soundId and `reset_bus_setting`; planner emits them for fixtures.
- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement**, rebuild packages, rebuild the worktree web dist.
- [ ] **Step 4: Run — PASS**, then the live route check: **0 differences left**, 0 refused steps; put the printed
  summary in the report.
- [ ] **Step 5: Commit.**
