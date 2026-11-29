# Schools: the piano school — design

Date: 2026-11-29. Repo: `casperaki` (web app `apps/web`, brain `apps/brain`).

## Intent

The owner wants a new **Schools** area in Casperaki. The first school is a **piano school for a small child**, in the
general flow of a classic German-language beginner method such as Hans Bodenmann's. The method starts at middle C, one
hand at a time, and adds one new note or one new note length at a time. Little songs with words are the reward.

The full school is **8 volumes of 20 exercises**, from a single note up to a simple two-hand minuet. **Volume 1 is built
now.** The child watches and listens: the score for both hands, a keyboard with the animated hands playing it, and the
sound of the concert grand. Then the child plays along on their own piano. Casperaki does **not** listen to or check
the child's playing (owner: "for now Casperaki doesn't listen").

## Goals

- A **Schools** entry in the top navigation. Inside it: Piano, then the volumes, then the exercises.
- **Volume 1: 20 exercises, written by hand** (owner's choice; not generated). Each has a title, a one-line note on
  what it teaches, a tiny text the child can sing (our own words, English), 4–8 bars, a slow tempo, and a finger number
  on every note.
- Each exercise shows **the score on two staves** (treble for the right hand, bass for the left), even when one hand
  rests. Below it, **the keyboard with two 3D hands**: the right hand that exists today and a new left hand. The hand
  that is playing is the one that moves. Finger numbers appear on the score and on the pressed keys.
- Playback on the concert grand (`LEARN_PIANO_ID`, the Learn view's piano), with the Learn view's practice tempo,
  metronome click and loop.
- Volumes 2–8 appear as "coming soon" so the shape of the school is visible.

## Non-goals

- No listening to the child (microphone or MIDI), no scoring, no progress tracking (for now).
- No volumes 2–8 content yet.
- No other instruments' schools yet. The structure should make adding one obvious, but nothing is built for it.
- No copying of Bodenmann's or any other method's pieces, texts or pictures (copyrighted); only the general flow is borrowed. Public-domain traditional melodies (e.g. Frère Jacques) may be used, credited as the source (owner 2026-11-29: "it's fine to use open source melodies").

## Anti-goals

- Exercises that are musically wrong for a child: a bar with the wrong number of beats, a finger that cannot reach the
  note from the hand's position, a note outside the volume's range, two new things introduced at once.
- Generated or LLM-drafted exercises (owner chose handwriting).
- A second copy of the Learn view's score, keyboard or hand code: the school reuses them, extended where needed.

## Approaches considered (the exercises)

1. **Written by hand as data, checked automatically — CHOSEN by the owner.** Real little tunes. The checks enforce
   each volume's rules. The owner reviews volume 1 before volumes 2–8 are written.
2. Generated from rules. Fast and extends to all volumes, but sounds mechanical. Rejected.
3. LLM-drafted, then corrected. About as much work as handwriting because notation errors are common, with a weaker
   result. Rejected.

## Volume 1: "Middle C and its neighbours"

One hand at a time; the hands take turns but never play together. No black keys. Middle C position: both thumbs share
middle C. The right hand goes up (C D E F G); the left hand goes down (C B A G F). The order (exercise numbers):

| # | Hand | Notes | New thing |
|---|---|---|---|
| 1 | right | C (thumb) | quarter notes, 4/4 |
| 2 | left | C (thumb) | — |
| 3 | right | C D | — |
| 4 | left | C B | — |
| 5 | right | C D E | — |
| 6 | left | C B A | — |
| 7 | right, then left | C–E, C–A | half notes |
| 8 | taking turns | C–E / C–A | question and answer: one bar right, one bar left |
| 9 | right | C–F | — |
| 10 | left | C–G | — |
| 11 | taking turns | so far | whole notes |
| 12 | right | C–G | the whole five-finger position |
| 13 | left | C–F | the whole five-finger position |
| 14 | either | so far | the quarter rest |
| 15 | either | so far | small leaps (a third: C–E, D–F) next to steps |
| 16 | either | so far | 3/4 time and the dotted half note |
| 17 | either | so far | soft and loud (p, f) |
| 18–20 | taking turns | all of volume 1 | little songs (the volume's reward) |

"So far" means only the notes, lengths and signs introduced up to that exercise. The builder writes the music within
this order. The owner reviews the 20 exercises once they are playable.

## How it works (decided)

- **Exercises are data in the repo**, one file per volume (format is the builder's call). Per exercise: number, title,
  "teaches" line, time signature, tempo, and per hand a list of notes. Each note has pitch, start beat, length, finger,
  and optionally a syllable of the text; there are also dynamics.
- **Fingering is written in the data, not computed.** It is authored by hand like the notes. The existing
  `fingering.ts` is right-hand only and is not used for the school.
- **Automatic checks (tests)** over every exercise:
  - every bar is full for its time signature;
  - every note is in the exercise's allowed set, which follows from the volume order above;
  - every finger matches the note in the fixed five-finger position (volume 1 has no hand moves);
  - only the "new thing" of that exercise is new compared with the exercises before it;
  - text syllables, if present, fit the notes.
- **The page reuses the Learn view's parts:** `Score` (abcjs), `Keyboard`, `PianoHand`, the play clock, the practice
  tempo, metronome and loop.
  - The score needs a **grand staff** (two staves, treble and bass, joined).
  - The score needs **3/4 time**. `notation.ts` assumes 4/4 today (16 steps per bar).
  - The 3D scene needs a **left hand**: the WebXR generic hand's left model, MIT like the right one, stored next to
    `apps/web/public/hands/right.glb` with its licence. It is posed like the right hand, mirrored.
- **Playback:** the exercise's notes play on the concert grand. Both hands are one piano part, so the existing
  piano-preview path can render it.

## Calls made after the builder check (correctable)

- **Following along:** as in the Learn view, the pressed keys light up and the score follows the playhead. No
  count-in: Play starts the music at once. Repeat is off by default (a toggle). Middle C is in the centre of the
  keyboard, 3D and 2D, with a symmetric range around it (owner, 2026-11-29).
- **The resting hand's staff** shows proper rests (a whole-bar rest per bar), as a printed book does.
- **Taking turns** is written per exercise in the data, by bar or by phrase as the music suits. The checks do not
  constrain it beyond "never both hands at once" in volume 1.
- **Hand position:** both thumbs on middle C. The right hand plays C D E F G with fingers 1–5; the left hand plays
  C B A G F with fingers 1–5. Small leaps (thirds) are allowed in either hand from exercise 15 on.
- **The per-exercise allowed set** is written in the data as the source of truth: the notes per hand, note lengths,
  rests, time signature and dynamics. It is derived from the order table above. The checks test each exercise
  against it, and test that each exercise's set differs from the one before only by its "new thing".
- **Dynamics are heard,** not just shown: p and f set the notes' velocity. If the piano-preview path ignores
  velocity, the builder makes it honour it.
- **Controls:** the Learn view's practice tempo, metronome and loop are extracted into shared components that both
  the Learn view and the school use. That extraction is wanted; copying them is not.
- **Devices (owner 2026-11-29): computer and tablet.** The pages fit a tablet held landscape or portrait (e.g. an iPad
  on the piano's music stand). Buttons are touch-sized, and the 3D hands run smoothly on a tablet: if they cannot,
  that is a failure to fix, not a reason to drop the hands silently.
- **Volumes 2–8** show a title and a one-line topic each, written by the builder in the flow of the method, ending in
  volume 8 with the simple two-hand minuet.

## Left to the builder (my calls, correctable)

- The data format and where the files live (web, brain, or a shared package), and the route names.
- How the playback is rendered and cached (an exercise is short and fixed, so it can be rendered once).
- The look of the Schools, Piano and Volume pages. Cards per exercise are proposed, in the app's existing UI kit.
- Who can see Schools: all signed-in users (my call).
- The texts' language: English (my call; the app is English).
