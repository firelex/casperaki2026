# The Studio assistant starts the app's jobs (piece 1 of 5)

Owner, 2026-12-06: "It would be great if DeepSeek had the tools to all of this - it's the studio assistant after all."
The five pieces, in order: (1) starting jobs, (2) check renders, (3) audio-track fades + ACE versions to choose from,
(4) choosing takes line by line, (5) a mastering reference per song. Every new ability is also a control in the
editor; the assistant only does what the user could do by hand (its system prompt's rule). This document is piece 1.

## Intent

The assistant (DeepSeek, `apps/brain/src/assistant`) can start every background job the editor's buttons start, with
the same settings the dialogs offer, and can see how this song's jobs are doing. Today it has 37 tools for the
arrangement and the mix and none for the vocals or ACE.

## Goals

- Tools that start: Sing, Write lyrics, Write rap lyrics, Add ACE layer (instrument layers), Add ad-libs, Rap,
  Add vocal FX, Transcribe an uploaded track, Clean an uploaded track.
- A tool that lists the user's singers (Sing needs one), one that lists this song's jobs (kind, state, when, error),
  and one that cancels a job.
- A started job behaves exactly as if the button was pressed: the page saves the song first, starts it through the
  same code, the Tasks menu shows it, and its result goes into the song when playback stops.

## Non-goals

- Transcribe from a recording: it needs the user's own audio. The assistant tells the user to use the button.
- Waiting for a job inside a reply, or describing its result before it has arrived.
- New job kinds, several ACE versions (piece 3), line-by-line takes (piece 4).

## Anti-goals

- A job the user did not ask for. Jobs cost GPU minutes and replace takes; the assistant starts one only on a clear
  request, and says it runs in the background and takes minutes.
- A second way of starting jobs that drifts from the buttons (skipping the save, other defaults).

## Approach (chosen)

Considered:
1. **The brain tool returns a page action; the page starts the job through the buttons' own code** (chosen). The
   save-before-start, the Tasks menu and the apply path stay one path.
2. The brain starts the task itself from the assistant route. Rejected: the page's unsaved edits would be missed or
   need a second save path.

Design:
- `apps/brain/src/assistant/tools.ts`: one tool per job. Each checks its arguments against the song (sections exist,
  the singer exists, the instrument and voice are known, the track is an uploaded audio track, Sing/Rap have words)
  and refuses with a `ToolError` naming what is wrong, with the same rules the dialogs apply. It returns
  `{ summary, action: { kind: 'startTask', task } }`, `task` being the dialog's own request (kind + settings).
- `list_singers` and `list_jobs` read the brain's singer and task stores for the signed-in owner (the tool context
  gains the owner's id and those stores). `cancel_job` cancels through the task store, only a job of this song.
- `apps/web/src/editor`: the button handlers in `TimelineView.tsx` that call `onSaved(... tasksApi.startX ...)` move
  into one shared hook; `TimelineView` and `AssistantPanel` (its `startTask` case) both use it.
- The system prompt gains the job rules (only on request, runs in the background, the result arrives when playback
  stops, ask `list_jobs` when the user asks how it is going). The guide topic `studio.md` lists what the jobs do.

## Left to the builder

Tool names and the exact argument shapes (mirroring `tasksApi`), the hook's name, how the owner's stores reach the
tool context.

## Tests

Brain: each tool's action for good arguments and its refusal for each bad one; `list_jobs` only lists this song's
jobs; `cancel_job` refuses another song's job. Web: a `startTask` action calls the same starter the button does
(save first, then the start request).
