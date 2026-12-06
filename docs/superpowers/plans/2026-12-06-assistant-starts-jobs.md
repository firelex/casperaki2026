# The assistant starts the app's jobs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Studio assistant can start Sing, Write lyrics, Write rap lyrics, Add ACE layer, Add ad-libs, Rap, Add vocal FX, Transcribe/Clean an uploaded track, list the singers, and list/cancel this song's jobs.

**Architecture:** A brain tool checks the request with the task manager's own checks (without starting) and returns a `startJob` page action carrying the task request (the POST /api/tasks body minus songId/song). The page starts it through the same save-then-start path the buttons use.

**Tech Stack:** TypeScript, Express, zod, vitest (brain), React + vitest (web).

**Spec:** `docs/superpowers/specs/2026-12-06-assistant-starts-jobs-design.md`

## Global Constraints

- No fallbacks: a bad request is a `ToolError` naming what is wrong; anything unexpected throws.
- The assistant starts a job only on a clear request (system prompt rule).
- Targeted tests only; no local web build in the shared tree; work in a worktree branch, merge into feat/full-flow, deploy with `./deploy/datigator/deploy.sh`.

## Review Focus

1. An edit and a job in one reply ("change the chorus words, then sing it"): the job must start on the edited song, not the one before the edit.
2. A job asked for while the same kind already runs on the song (ACE one at a time, Sing): refused with the task manager's reason, not started twice.
3. A singer id the model made up: refused, with the list of singers in the message.
4. `cancel_job` on another song's job or a finished one: refused.
5. Rap on a section without rap lyrics: refused ("write rap lyrics first").

---

### Task 1: The task manager checks a request without starting it

**Files:**
- Modify: `apps/brain/src/tasks/tasks.ts` (the `start*` methods for writeLyrics, sing, writeRapLyrics, aceLayer, vocalFx, transcribeTrack, cleanTrack)
- Modify: `apps/brain/src/routes/tasks.ts` (export the body schema's job part as `JobRequestSchema`)
- Test: `apps/brain/test/assistant-jobs.spec.ts`

**Interfaces:**
- Produces: `type JobRequest` = the POST /api/tasks body for those 7 kinds without `songId`/`song` (aceLayer covers layers, ad-libs and rap by `instrument`); `BackgroundTasks.check(ownerId, songId, song, req: JobRequest): void` (throws `TaskError` exactly as the start would); `BackgroundTasks.startJob(ownerId, songId, song, req): TaskRow` (the route uses it for these kinds).

- [ ] Step 1: tests — `check` throws the same `TaskError` code as the start for: unknown singer (`unknown_singer`), a second ACE task while one runs, unknown ACE instrument (`invalid_options`); `check` inserts no task (store's task list unchanged); `startJob` with a good sing request returns a running row.
- [ ] Step 2: run `pnpm -C apps/brain exec vitest run test/assistant-jobs.spec.ts` → FAIL (no `check`).
- [ ] Step 3: split each start method into a private `prepare<Kind>` (parse + `checkCanStart`, returns options) and the insert; `check` = prepare only; `startJob` dispatches on `kind`. Route: the 7 kinds go through `startJob`.
- [ ] Step 4: rerun → PASS; also `test/tasks*.spec.ts` that cover these kinds → PASS.
- [ ] Step 5: commit.

### Task 2: The assistant's job tools

**Files:**
- Modify: `apps/brain/src/assistant/tools.ts`, `route.ts`, `apps/brain/src/bootstrap.ts`, `apps/brain/src/routes/singers.ts` (export `singersOf(dir, users, owner): {id,name,description,own}[]`, the list GET /api/singers shows)
- Modify: `apps/brain/data/guide/studio.md` (what each job does, how long, where the result appears)
- Test: `apps/brain/test/assistant-jobs.spec.ts`

**Interfaces:**
- Consumes: `BackgroundTasks.check`, `JobRequest`.
- Produces: `ClientAction` gains `{ kind: 'startJob'; job: JobRequest; label: string }`. `ToolContext` gains `jobs?: { ownerId; songId; tasks: BackgroundTasks; singers(): Singer[] }` (absent: the job tools refuse, "jobs are not set up here").

Tools (args mirror the dialogs): `list_singers {}`, `list_jobs {}` (this song's tasks: id, label, state, started, message), `cancel_job {jobId}`, `sing {sections, singerId}`, `write_lyrics {sectionKinds}`, `write_rap_lyrics {style, sections}`, `add_ai_track {instrument, words?, startBar?, endBar?, sectionKinds?, hears}`, `add_adlibs {lyrics, style, voice, sections}`, `rap {style, sections}` (rapWords from the song's written rap lyrics, as the Rap dialog takes them), `add_vocal_fx {}`, `transcribe_track {track}`, `clean_track {track, separate, dereverb, chain}`.

- [ ] Step 1: tests (through `runTool`): each tool with good args returns `action.kind === 'startJob'` with the job body; unknown section → ToolError naming the sections; made-up singer → ToolError listing the singers; rap without rap lyrics → ToolError; `cancel_job` of another song's job → ToolError; `list_jobs` lists only this song's jobs; one route test (scripted model calls `sing`) gets a `tool_result` with the action.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: implement; `check` failures (`TaskError`) become `ToolError` with its message. System prompt: jobs only on a clear request; say it runs in the background, takes minutes, and its result goes into the song when playback stops; never describe a result before it has arrived; `list_jobs` when asked how it is going; Transcribe from a recording is the user's button.
- [ ] Step 4: rerun → PASS, plus `test/assistant.spec.ts` → PASS.
- [ ] Step 5: commit.

### Task 3: The page starts the job like the buttons do

**Files:**
- Create: `apps/web/src/editor/startJob.ts` (`useStartJob()`: save-then-start via `startOnSaved`, then invalidate `tasksQueryKey`)
- Modify: `apps/web/src/api/tasks.ts` (`startRequest(songId, song, job)`; the `startX` helpers call it), `TimelineView.tsx` (its `onSaved` uses the hook), `AssistantPanel.tsx` (`startJob` case)
- Test: `apps/web/test/assistant-jobs.test.ts`

**Interfaces:**
- Consumes: `ClientAction` `startJob` from Task 2.
- Produces: `useStartJob(): (job: JobRequest) => Promise<void>`.

- [ ] Step 1: tests — `startRequest` posts `{...job, songId, song}`; every `tasksApi.startX` posts the same body as before (one assertion per helper); the panel's `startJob` runs after the edit from the same reply is in the session (the job's posted song contains the edit).
- [ ] Step 2: run `pnpm -C apps/web exec vitest run test/assistant-jobs.test.ts` → FAIL.
- [ ] Step 3: implement. The panel queues `startJob` actions and runs them in an effect after the render that carries the reply's edits; an error shows in the panel's action error ("Sing failed: …").
- [ ] Step 4: rerun → PASS, plus `test/tasks.test.ts test/sing.test.ts` → PASS; `pnpm -C apps/web exec tsc --noEmit` clean.
- [ ] Step 5: commit, merge into feat/full-flow, push, deploy; live check: ask the assistant on a throwaway song to write lyrics, see the job in the Tasks menu; delete the throwaway song.
