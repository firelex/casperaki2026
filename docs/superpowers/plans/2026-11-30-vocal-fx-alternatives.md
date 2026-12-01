# Vocal FX alternatives Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add vocal FX offers up to 3 alternative effects at each suggested position, all rendered with previews, of
which the person picks one. Two new effects come with it: a delay on the last syllable of a line, and a reverb bloom
over the song-title words.

**Architecture:** This extends the built "Add vocal FX" pipeline (base spec `docs/superpowers/specs/2026-11-29-vocal-fx-design.md`,
add-on spec `docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md`). The brain chooses positions and their
alternatives, the Python `fx` stage renders every alternative's patch and previews, `vocal-fx` artifacts store them
(alternatives share a group id), and the web's Vocal FX list shows each group as one row with a choice.

**Tech Stack:** TypeScript (zod, vitest), Python 3.10 (numpy, scipy, pedalboard), React with `@teamsuzie/ui`.

**Spec:** the owner's requests of 2026-11-29 and 2026-11-30, as recorded with rulings in the ledger
`.superpowers/sdd/2026-11-29-vocal-fx-addon/progress.md` (lines beginning "Owner: suggest more than one effect",
"Owner: on line endings", "Owner: over the title words"), approved again by the owner 2026-11-30 ("yes, please
continue"). This plan is the written design.

## Global Constraints

Everything in the base and add-on plans' Global Constraints still holds (no fallbacks: fail loud with a message naming
what is wrong; every timing rule uses sung ends; hard rules refuse, taste rules warn). In addition:

- **New effect ids, exact:** `syllableDelay` (add), `reverbBloom` (add). List names: "Delay (last syllable)",
  "Reverb bloom". Neither silences backings.
- **Group field:** `VocalFx.group?: string`. Artifacts with the same `group` in the same section are alternatives at
  one position. An artifact with no `group` is a group of one (every effect made before this plan).
- **At most 3 alternatives per group.** Only effects that pass the hard melody rules at that position are offered.
- **One playing per group:** at most one artifact of a group is unmuted. `setVocalFxOn` and `approveVocalFx` enforce
  it: ticking or approving one mutes the others of its group. `setVocalFxOn` with two of one group throws, naming both.
- **Reject** removes only that alternative (and records the rejection as today); the rest of the group stays.
- **A new run** keeps an approved artifact and drops the other, unapproved, members of its group.
- **Caps count positions, not artifacts:** at most 10 suggested positions and 6 ticked (MAX_SUGGESTIONS, MAX_ON); the
  per-effect variety caps (3 suggested, 2 ticked) count the group's playing (top-ranked) member only.
- **Copies into same-type sections** ("Approve in every Chorus", suggestion copies) copy the whole group.
- **syllableDelay:** the delay throw's sound (DELAY_BEATS 0.75, DELAY_REPEATS 4) on the line's last word's LAST NOTE
  only. Offered only when the last word has at least 2 notes (one-syllable words keep the whole-word delay throw). Same
  gap rule as the delay throw.
- **reverbBloom:** wet-only big bright reverb (about 3 s decay, as reverb throw) over the words, rising in over the
  words and ending in a tail of at most REVERB_THROW_OVERHANG_SEC after the last word's sung end, faded to silence
  before the next sung note of the take. Suggested where a line's sung words contain the song's title as a
  case-insensitive word sequence (punctuation ignored); also offered by right-click "Add vocal effect" on any words.
- **Line-end group:** a line end with a gap offers, in rank order, the effects that fit among delayThrow,
  syllableDelay, echo, reverbThrow, tapeStop (the top 3 that fit).

## Review Focus

1. A song saved before this plan (no `group` anywhere) loads, lists and plays exactly as before.
2. Two members of one group ticked through a stale editor tab: the edit is refused with a clear message, the song is
   unchanged.
3. Approving an alternative in a group that was copied into every chorus: each chorus's group switches to the same
   effect.
4. A title that appears split across two lines, or a one-word title: the one-word title matches only the whole word
   ("Pop" not "Popping"); a split title is not suggested.
5. A `syllableDelay` on a last word whose last note is shorter than the slack: refused by the hard rule, never sent to
   the service.

---

### Task X1: Song data, edits and Python effects

**Files:**
- Modify: `packages/song-schema/src/vocal-fx.ts` (ids, modes, silences-backings, `group`),
  `packages/song-schema/src/vocal-fx-moments.ts` (rules and extents for the two effects),
  `packages/arrangement/src/edits/vocal-fx.ts` (one-per-group in setVocalFxOn/approve, reject keeps the group, the
  merge drops unapproved members of an approved one's group), `apps/models/services/vocals/pipeline/fx.py`
  (`syllable_delay`, `reverb_bloom`, `_apply`/`run` wiring), the brain's service effect-id map if one exists,
  `apps/web/src/editor/sequencer/vocalFxList.ts` labels.
- Test: `packages/song-schema/test/vocal-fx*.spec.ts`, `packages/arrangement/test/*vocal-fx*.spec.ts`,
  `apps/models/services/vocals/tests/test_fx.py`.

- [ ] Failing tests: the schema accepts `group` and the two ids with their modes; old songs parse unchanged (Review
  Focus 1); setVocalFxOn refuses two of a group and approve mutes the rest of the group (Review Focus 2); reject keeps
  the others; the rules for both effects firing and not firing (Review Focus 5); Python: `syllable_delay` echoes only
  the last note's audio (energy before that note's start in the patch is silent) and ends by gap end;
  `reverb_bloom` is wet only, matched level within 1 dB of the word's level, silent by its end; one `run` per new effect.
- [ ] Run them and see them fail. Implement. Run them and see them pass, with
  `pnpm -C packages/song-schema build && pnpm -C packages/song-schema test`, `pnpm -C packages/arrangement build` and
  the vocal-fx specs there, and `tests/test_fx.py`.
- [ ] Commit.

### Task X2: Brain: groups, the two effects' suggestions, rendering every alternative

**Files:** `apps/brain/src/vocalFx/moments.ts`, `cues.ts`, `vocalFxTask.ts`, `apps/brain/src/routes/vocalFx.ts` if the
right-click path needs the new effects; tests beside the existing vocal-fx brain specs.

- [ ] Failing tests: chooseMoments returns positions with up to 3 alternatives that each pass the hard rules, top-ranked
  first and the only one on; caps count positions; the variety caps count playing members; the line-end group's order;
  syllableDelay offered only for a multi-note last word; reverbBloom suggested on the title words (Review Focus 4);
  every alternative is sent to the service and stored with the shared `group`; copies into same-type sections copy the
  whole group and approve-all applies the chosen effect to each copy (Review Focus 3); a run keeps an approved member and
  drops its group's other members; the DeepSeek prompt (plain English) names the two new effects.
- [ ] Run them and see them fail. Implement. Run them and see them pass, plus `tsc --noEmit`.
- [ ] Commit.

### Task X3: Web: one row per position with a choice

**Files:** `apps/web/src/editor/sequencer/VocalFxWindow.tsx`, `vocalFxList.ts`, `VocalFxLane.tsx`,
`vocalFxPlace.ts` (right-click offers the two new effects), their tests.

- [ ] Failing tests: rows group by `group`; a group row shows each alternative's name and a Play button for each
  (with and without), the playing one marked; choosing another switches which is on (one setVocalFxOn op); Approve and
  Reject act on the chosen alternative; a group of one looks like today's row; the timeline lane shows only the playing
  member.
- [ ] Run them and see them fail. Implement with `@teamsuzie/ui` primitives (a radio-style choice within the row).
  Run them and see them pass, plus `tsc --noEmit`, and a vite build into the scratchpad (never into apps/web/dist).
- [ ] Commit.

### Task X4: Ship (needs the owner's OK)

- [ ] Full suites; merge `origin/feat/full-flow`; ask the owner; push, `deploy.sh` from `~/apps/casperaki` after a
  fast-forward pull, restart svc-vocals when idle.

### Task P: Ping-pong stutter

Owner 2026-11-29: "ping-pong stutter (repeats hard L/R)"; from the listening spike he chose demo **G2**
(`scratchpad/hardtune-spike/scripts/pingpong2.py`, the G2 variant): 1/16-note slices, hard left/right alternating,
taken from the word's centre.

**Files:** as Task X1/X2 for a new effect: `packages/song-schema/src/vocal-fx.ts`, `vocal-fx-moments.ts`, the brain's
`moments.ts`/`cues.ts`/`vocalFxTask.ts`, `fx.py`, `vocalFxList.ts` (label), `vocalFxPlace.ts` (right-click), tests.

- **Id and mode, exact:** `pingPongStutter` (add); list name "Ping-pong stutter"; does not silence backings.
- **Sound:** the G2 demo's: 1/16-note slices from the word's centre, alternating hard left and hard right, over the
  beat before the word (as the lead-in stutter: the word itself plays from the take, on time). Level matched to the
  word. On a mono take the patch is stereo (the engine plays add patches in stereo — confirm in the adapter, and raise
  if a mono take cannot be panned).
- **Placement:** the lead-in stutter's rules exactly (first word of a line, a silent beat before it in the take, which
  may lie in the previous section), so it is an alternative in the same group as the lead-in stutter and the reverse
  swell on a chorus's first word.
- **Suggested** by the melody rules (ranked just below the lead-in stutter) and by the language model (plain-English
  description: "the start of a word bounced quickly between the left and right speakers, for a word worth punching");
  offered by right-click.

- [ ] Failing tests: schema id/mode; rules fire/not fire as the lead-in stutter's; Python: slices are 1/16 note long,
  alternate hard L/R (each slice's energy is in one channel only), patch ends at the word start, level within 1 dB;
  one `run`; brain: offered as an alternative with the lead-in stutter; web label and right-click.
- [ ] Run, see them fail, implement, see them pass (all the suites X1–X3 ran). Commit.
