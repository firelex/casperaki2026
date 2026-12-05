# Assistant as teacher: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkboxes.

**Goal:** the Studio assistant explains the open song's composition and production.
**Architecture:** the page sends what it has measured (mix, levels, engine notes) with each message; the brain's tools turn
that and the song into plain text for the model; a topic guide holds the principles.
**Tech stack:** TypeScript, zod, vitest, the existing assistant route.
**Spec:** `docs/superpowers/specs/2026-12-05-assistant-teacher-design.md`

## Global constraints

- No fallbacks: missing data is said plainly or thrown.
- Prompts and guide in plain English; no statistics, no named artists.
- Changing the mix needs Pro mode; reading it does not.

## Review focus

- Levels still being measured: the tool says so instead of guessing.
- The song was edited earlier in the same reply: levels and notes are from before it, and the tool says so.
- A section without vocals, or a song without any: `explain_melody` says so.
- Chords outside the key and slash chords get a truthful label.
- Minor keys: numerals are read in the minor key.

### Task 1: The page measures and sends

**Files:** `apps/web/public/workers/casperaki-meter-worker.js`, `apps/web/src/audio/livePlayer.ts`,
`apps/web/src/editor/songFacts.ts` (new), `mixSnapshot.ts`, `AssistantPanel.tsx`; test `apps/web/test/song-facts.test.ts`.

**Produces** request fields: `pro: boolean`, `mix`, `levels: {track, sections: {section, rmsDb: number|null, peakDb: number|null}[]}[]`,
`parts: {track, notes: [startBeat, lengthBeats, midi][], hits: [drum, startBeat][]}[]`.

- [ ] Test: two lanes of one vocal track add up as energy; a silent section is null; sections are cut at their bars.
- [ ] Worker sends `rms` with `done`; `LaneMeters.rms`; `livePlayer.measured(key)` and `onMeasured(fn)` share the timeline's run
      (a second run would cancel it).
- [ ] `levelsBySection(meters, song)` and `partsOf(events)`; the plugin's `role` in the mix snapshot; panel sends all of it.

### Task 2: Tools that read the song

**Files:** `apps/brain/src/assistant/explain.ts` (new), `mixTools.ts`, `tools.ts`, `route.ts`; test `apps/brain/test/assistant-explain.spec.ts`.

- [ ] Tests: numerals in major and minor, a borrowed chord, a slash chord; melody degrees and chord tones; no vocals; levels
      not measured; stale after an edit; `get_mix` without Pro, `set_track_mix` refused without Pro.
- [ ] Implement the tools of the spec.

### Task 3: The guide and the prompt

**Files:** `apps/brain/data/guide/*.md`, `apps/brain/src/assistant/guide.ts`, `route.ts`; test `apps/brain/test/assistant-guide.spec.ts`.

- [ ] Tests: every topic loads with a title and summary; an unknown topic is a ToolError naming the topics.
- [ ] Write the topics, checking each claim about the app against the code; rewrite the system prompt.

### Task 4: Try it on real songs

- [ ] Ask the live model a dozen real questions about a generated song; fix what reads badly.
- [ ] Full brain and web tests, typecheck, docs, review, merge, deploy.
