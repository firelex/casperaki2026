# Upload and record tracks: design

Owner's request (2026-11-29): "add an upload track function to the app. The user would have to specify which
instrument group the track gets routed to. By default it would go right where it's been added, but we should also add
drag and drop for the tracks." Follow-ups: the start point is "choose in the dialog"; "uploaded tracks should also be
movable left and right"; "if it's a recording track we want count-in and click both optional"; "for vocal, we should
utilize our hum to melody function to transcribe"; dragging a track "only reorders"; storage "B: whole clip"; vocal
uploads become their own vocal lanes ("we could have multiple vocal lanes ... they all get routed to the vocal group").

## Intent

Bring your own parts into a song: a stem bounced from a DAW, a guitar or a vocal idea recorded in the browser. They
play, mix and export with the generated tracks. A vocal also gets its notes, so it can be seen and worked with like the
song's melody.

## Goals

- **Upload track…** and **Record track…** in a track's right-click menu. The new track is listed right below the
  track you clicked.
- The dialog asks for:
  - the **group** it is routed to: one of the mix's group buses (Kicks, Drums, Percussion, Bass, Keys, Synths, Lead
    synths, Acoustic guitars, Electric guitars, Orchestral, Vocals, FX). The clicked track's group is the default.
  - the **start**: a section picker, the song's first section by default. The audio starts at that section's first
    beat.
  - the **name**: the file name for uploads, "Recording N" for recordings, "Vocal N" in the Vocals group. The name
    can be edited and must not be taken.
- **Recording** plays the song from the chosen start at its tempo while the microphone records. A **count-in** (one
  bar) and a **click** are separate checkboxes, both off by default. The recorder reuses the hum page's code
  (HumSongPage: click scheduling, first-sample timing).
- **Nudge:** drag the track's clip left or right on the timeline. It snaps to sixteenths; hold Shift to move it
  freely. The clip may start before the song does (its start is trimmed) and may run past the song's end (cut at the
  end).
- **Reorder:** drag a track's header up or down in the track list. The order is saved with the song and the mixer
  follows it within each group. Dragging never changes routing.
- **Delete track** in an uploaded track's menu.
- **Vocal:** a track in the Vocals group becomes its own vocal lane "Vocal N" (the lead Vocal is never touched). Its
  notes come from the hum service's pitch-only transcription (click mode at the song's tempo, snapped to the key, as
  Transcribe melody does without lyrics). They are timed from the clip's start and shown on the lane in the piano
  roll and notation. Nudging the clip moves its notes with it.

## Non-goals

- No time-stretching. A tempo change marks the track out of date (shown as stale takes are, and left out of
  playback), so it has to be uploaded or recorded again, as AI-generated tracks are today. Owner 2026-11-29: "We can
  add time stretching later" (for all audio tracks).
- One clip per uploaded track; no cutting, trimming or fades inside it.
- No Sing, Write lyrics or rap on "Vocal N" lanes. Their notes are never played by the vocal piano.
- No automatic latency measurement for recordings: nudging fixes any offset.

## Anti-goals

- An upload that silently plays somewhere other than where you put it, or through a group you didn't choose.
- Changing the generated tracks or the lead Vocal's melody.

## Approaches

- **A. One clip per section** (the ACE layer and Rap path): a section edit drops only that section's clip. But each
  nudge means the brain cuts every clip again, a few seconds per move, and clips stop at section ends.
- **B. One whole clip with a start time** (chosen by the owner): the file is stored once, and the track keeps a start
  time. Nudging edits that number, so it is instant. The engine needs audio clips that start anywhere, including
  before 0 s.

## Design

- **Song data:**
  - A new AI artifact kind `user-audio`, with a new attachment scope: `{ scope: 'track', instrument, group, startSec }`.
    - `startSec` is the clip's start from the song's start, and may be negative.
    - `group` is the bus.
  - The artifact's fingerprint records the song's tempo at upload. A different tempo makes it out of date.
  - A new optional song field `trackOrder: string[]` (track names). Tracks not listed keep today's name ranking.
- **Vocal lanes:** "Vocal N" is the uploaded track itself. Its transcription (notes in seconds from the clip's start)
  is kept on its artifact and shown as notes on the lane, so nudging moves them with the clip. There is no instrument
  definition, so nothing can play its notes.
- **Brain:**
  - `POST` upload with the file (any format ffmpeg reads; up to 100 MB and 10 minutes).
  - It converts to Ogg Vorbis (q6) in the takes directory under its sha256, levelled to -24 LUFS (the library's
    level). The Vocals group is levelled to -16.8 LUFS instead, as lead takes are. The fader trims from there.
  - A vocal upload then runs a background task (the existing task system) that transcribes and writes "Vocal N"'s
    notes. Other uploads apply at once.
  - Nudge, reorder and delete are plain song edits.
- **Engine:**
  - engine-adapter turns each `user-audio` artifact into an `audioClips` lane. Its clip has an absolute `startSec`
    and a `sourceOffsetSec` (how far into the file to begin when the start is before 0).
  - The lane plays through the chosen group bus with that group's standard sends.
  - The WASM resolver and sampler honour both fields. Server renders and exports use the same path.
- **Browser playback** loads the Ogg take as it loads other takes.

## Left to the builder

- How a group maps to the engine lane (a representative `lowLevelType` per bus, or a direct bus field).
- The dialog's layout, which should match the existing dialogs (SectionKindsDialog's style).
- Drag-and-drop mechanics for track headers and clips (pointer events; no new library unless one is already in the
  web app).
