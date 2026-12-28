# Music Production school — design

Date: 2026-12-05. Status: for the owner's approval (the owner's answers to the review are in).

## Intent

A third school on the Casperaki start page, **Music Production**, beside Piano and Drums. It teaches mixing and
production from the knowledge Casperaki already has (the Studio assistant's guide, the genre recipes and mix
settings). Casperaki is for the education sector: the pupils are beginners of school age with no studio background.

Each lesson is **theory and practice** (owner): a short explanation with examples to hear, then the pupil does it
themselves **in the lesson page** (owner), on a prepared song, and checks the result. The school also has a
**chatbot** (owner), a **tutor** that explains and hints but never does the exercise or gives its answer (owner,
option 1).

## Goals

- A Music Production card in the start page's Schools section, with its own picture, leading to its volumes.
- Volume 1, "Listening and Balance", built in full (about 12 lessons); volumes 2-8 listed as "Coming soon", as in the
  other schools.
- Every lesson: theory (plain words, "hear the difference" players), practice (a prepared song with only the controls
  the lesson needs), a Check button that says whether it is right and, if not, which way to go.
- A tutor chat beside the lesson that knows the lesson, the practice song and the pupil's current settings.

## Non-goals

- No change to the Piano and Drums schools beyond what sharing the list pages needs.
- No progress tracking, marks or teacher dashboards (not asked for).
- Volumes 2-8 are not written now.
- The practice does not open Studio; an "Open in Studio" project is a possible later addition, not this work.

## Anti-goals

- The tutor doing the exercise for the pupil, or saying the target value ("set the bass to −4 dB").
- Lessons whose song changes under them (see Approaches: songs are fixed files, never regenerated).
- Theory that recites numbers or says what the app does not do (the guide's rule: principles, true to the app).
- A full Studio mixer squeezed into the page: only the controls the lesson needs.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A (chosen by the owner)** | Shared school list pages, a new lesson page for production; each lesson's practice song is a fixed song file in the repo, with the lesson saying what is wrong with it and which controls the pupil gets; Check compares the controls with the range the lesson allows; the tutor is the Studio assistant in a school mode. | Songs must be prepared and stored; checks are exact and instant. |
| B | As A, but the practice songs are generated when the lesson opens. | Nothing to store, but generator changes silently change lessons (it happened to the Sing tests' song on 2026-12-05). Ruled out. |
| C | Checks by measured loudness instead of control settings. | Closer to what the ear hears, but slower, less exact and harder to explain when it fails. Fits a later mastering volume, not volume 1. |

## The parts

### 1. The school in the shared pages

- `SCHOOL_ENTRIES` (apps/web/src/schools/entries.ts) gets a third entry, with a picture made the same way as the other
  two (MiniMax-H3-Image, `public/start/production-school.webp`).
- The `School<E>` interface (apps/web/src/schools/school.ts) is shaped for play-along exercises (meter, bars, score,
  instrument). The volume and lesson lists are shared; the lesson page is not. Builder's call how to split it: e.g. a
  smaller shared `SchoolCatalogue` (id, title, intro, volumes of numbered, titled items with a one-line "teaches") that
  both the play-along schools and production implement, with the play-along fields staying on `School<E>`.
- Route: `/schools/production/...`, same address shape as the others (volume, lesson number); signed-out visitors get
  the same sign-in page.

### 2. A lesson (data)

One file per volume, like the drum school's `volume1.ts`. A lesson holds:

- number, title, one-line "teaches";
- **theory**: a few short paragraphs (Markdown or structured text), written for the pupils, drawn from the guide's
  topics;
- **examples**: "hear the difference" pairs, each a label and two versions of the practice song (e.g. "bass too loud" /
  "bass right"), expressed as mix changes on the lesson's song, not as separate audio files;
- **practice**: the song file, the starting changes that make it wrong (e.g. Bass +6 dB), the controls offered (which
  tracks' faders, mute/solo, which sends), the section to loop, and the **check**: for each control, the range that
  counts as right, with a message for too high and too low in the pupil's words.

### 3. The practice songs

- Fixed Casperaki song files kept in the repo (e.g. `apps/web/src/schools/production/songs/*.json`, or served by the
  brain: builder's call), with their render seeds pinned, like `reference-songs/`, so they render the same every time.
- **Who makes them (owner, 2026-12-05):** the builder makes 3-4 short songs in different styles, with real sung vocals
  (Sing), and sends the list to the owner to approve or swap before the lessons are tuned on them.
- **Their voices:** a sung voice plays from take files that live outside the repo (`BRAIN_VOCAL_TAKES_DIR` on
  datigator). The lesson songs' takes are copied into the repo (a few MB of MP3s) and served from there, so they
  cannot go missing; the playback of a lesson song must fail loudly if a take is missing, never fall back to piano.
- A few songs serve many lessons (one per style the volume needs); a lesson names its song and a section.
- A test checks every lesson's song parses, names tracks that exist, and that its starting state fails its own check
  while the target state passes.

### 4. The lesson page

- Top: theory, then the example players (A/B: play one, play the other, the same bar range).
- Practice: Play / Stop / loop the section, the offered controls only (faders in dB from the song's standard mix,
  mute, solo, sends as the lesson allows), Reset to the lesson's start, **Check**.
- Playback: the live player the schools use (`patternPlayer`); changes apply while playing through the player's live
  mix calls (`proMix` lane trim and sends, `setMuted`, `setSolo`). Builder to confirm these reach `patternPlayer`
  as they do Studio's player; the song played is the lesson's song with its starting changes.
- Check: compares the controls with the lesson's ranges; shows "right" or the first thing to change, in words ("the
  bass still covers the kick: try it lower"), never the number.
- Beside it on wide screens (below on phones): the tutor chat.

### 5. The tutor

- The Studio assistant (branch `feat/assistant-teacher`, `apps/brain/src/assistant/`) is merged into `feat/full-flow`
  as the first step of this work (owner, 2026-12-05); it answers from the guide (`apps/brain/data/guide/*.md`) and
  reads the song's mix.
- A **school mode** of its chat route: no saved project is needed (the Studio route checks the owner's project; the
  school's song is not one); it receives the lesson (title, theory, the task, but **not** the check's ranges) and the
  practice song.
- **No numbers (builder's call after review):** the pupil's settings reach the tutor in words relative to the lesson's
  start ("the bass is raised a lot", "the pad is a little lower", "the drums are soloed"), never in dB. School mode has
  no tool that reports dB (not Studio's `get_mix` or `get_levels`) and no tool that changes anything; it can read the
  song's parts and sections and the guide.
- **Chats (owner, 2026-12-05):** kept in the page only: never stored or logged by the brain, gone when the page closes.
  The tutor sticks to music and the lesson, and turns anything else politely back to the lesson.
- Its system prompt (plain English, as every prompt here): it is a tutor for a beginner of school age; it explains,
  asks what the pupil hears and gives hints that point the ear; it never states the target value or does the task;
  if asked for the answer, it gives a stronger hint instead.
- Same language model as Studio's assistant (`ASSISTANT_LLM_URL`); with none set the chat says so and the lesson still
  works.

### 6. Volume 1: Listening and Balance (proposal, to be written)

Lessons 8, 9 and 11 are shaped to the controls listed above, with no new engine work (builder's call after review):
lesson 8 has a listening-volume slider in the page (the page's own output level, not part of the mix); lesson 9
compares and changes which parts play in the verse and in the chorus (mute per section of the loop is not possible,
so the lesson loops the verse and then the chorus, each with its own song version); lesson 11 starts with every
fader pulled well down by the lesson's starting changes.

1. What a mix is: the tracks of a song, played one by one (solo).
2. Mute and solo: finding a part in the whole.
3. The fader: louder and quieter in small steps (1 dB, 3 dB, 10 dB).
4. What leads: the voice on top.
5. Kick and bass: the two that share the bottom.
6. The snare: the beat you feel.
7. Turn down first: clearing room for the voice.
8. Quiet listening: what disappears and what sticks out.
9. Verse against chorus: the chorus should feel bigger.
10. Too much of one thing: a part that hides the rest.
11. A balance from scratch: every fader at the same place, you set them.
12. Your balance: a whole short song, every main fader yours.

Volumes 2-8 (titles only, "Coming soon"): Space, Tone, Punch, Building a Song, Vocals, Mastering, Your Own Mix.

## Left to the builder

- How the shared list pages and the lesson page are split in code (part 1).
- Where the song files live and how the lesson page loads them (part 3).
- The exact controls and ranges of each lesson, tuned by listening (part 2), and the wording of theory and hints,
  within the guide's facts.
- The layout of the lesson page, matching the other schools' style.

## Addendum (2026-12-28): volumes 2 to 8, and what waits for the engine

**Built.** Volumes 2 to 8 are written (`apps/web/src/schools/production/volume2.ts` … `volume8.ts`), reordered to follow
the Learn book "Music Production" (its chapters: balance 3, tone 5, space 6, compression and distortion 7, arranging
1 and 8, then the voice, mastering and a whole mix): 2 Tone, 3 Space, 4 Squash and Crunch (was Punch), 5 Building a
Song, 6 Vocals, 7 Mastering, 8 Your Own Mix. The lesson model gained, as little as it needed:

- **Knobs** (`knobs.ts`): a control `{ kind: 'knob', lane, knob }` and a rule in `knobRules` (checked after `rules`,
  same shape as a fader rule). A knob's setting is a whole number of steps from the standard mix (0), kept in
  `MixSettings.knobs`; its slider is centred on the step's start and shows no number, like a fader, and stops at the
  knob's end stops. The knobs and what they turn, all live through `patternPlayer.proMix`:
  - Reverb, Echo, Chorus: the part's send to the reverb, delay or chorus bus (`laneSend`, absolute dB): one step is
    one dB from the part's standard send (the engine's resolved mix); a part whose standard send is off counts from
    an off level of −40 dB; the top is the engine's +12 dB.
  - Bass, Middle, Treble (one step one dB of the band), Bass cut (the high-pass), Treble cut (the low-pass): the
    `makeEQ` on the part's group bus (`busParam`).
  - Squeeze: the `makeLogical4` on the part's group bus (threshold down a dB a step, makeup up by about what the
    squeeze takes away). Crunch: the `makeHuge` on the bass bus.
  - Glue and Loudness (part `Master`, shown as "Whole song"): the master bus's `makeLogical4` and `makeADClip7` boost.
  The bus, the plugin's slot and its standard parameters come from the mix the engine resolves for the song
  (`patternPlayer.mixOf`: the lanes' fxGroups and sends, and the mix config the brain serves, CASPERAKI_MIX_CONFIG),
  planned while the lesson is prepared. A part on two buses, a bus without the plugin, two knobs on one parameter, or
  a part whose lanes have different standard sends is an error that stops the lesson from preparing. A bus knob
  changes every part on that bus (the voices share theirs): the knob's tooltip and a line under it name them.
- **Loops across sections**: `through` on a step or example loops from its section to the end of a later one, so a
  part that plays only in the later section is switched on or off there alone ("layers join in", "drop out, come
  back", call and response).

**Waiting for the engine (not built, not shown).**

1. *Left, right and centre* (book chapter 4; planned in Space): "Panning: the stereo picture", "The bass and the kick
   stay in the middle", "Two guitars, one each side", "Backing voices to the sides". The engine has no per-lane pan.
   It would need: a pan per lane (−1 left … +1 right, 0 centre) applied with an equal-power pan law to the lane's
   signal after its fader and before its group bus (the sends follow the panned signal, post-fader as now); a live
   export `mixer_set_lane_pan(lane, pan)` (allocation-free, ramped like the trim, throwing outside −1..1); the
   worklet's `proMix` message taking `lanePan: { lane, pan }` and `livePlayer.proMix` passing it; the mix config's
   `laneOverrides` accepting `pan` (and `MixOverrides` in `packages/song-schema` the same, so a saved mix and a render
   hear it); `Mixer::laneInfoJson` reporting each lane's pan in the resolved mix. For a mono sound the pan places it;
   for a stereo sound (most of Casperaki's) it should balance the two sides, which is what the lessons need. With
   that, a `pan` knob joins `knobs.ts` (a send-like knob on the part's own lanes) and the four lessons can be written.
2. *Width* (the chorus send can widen a sound, but there is no width control on a lane or bus) is not planned for a
   lesson; it would need a per-lane or per-bus mid/side width parameter, live, the same way.

**Not built for other reasons (no engine change needed).**

- *Drums that hit* (Squash and Crunch): the Drums part plays through two buses (the kick on `kicks` with Thunder, the
  rest on `drums` with Pyewacket), so one Squeeze knob has no one plugin to turn. It needs a drum-kit knob that turns
  both (Thunder's amount and Pyewacket's input gain together), defined and tuned by listening.
- *Choosing which parts play in each section* (Building a Song): Mute works on the whole loop. A real arrangement
  choice per section (the pad on in the verse, off in the chorus, within one loop) means editing the lesson song's
  `arrangement[section].instruments` and swapping the re-lowered song in at the same play position
  (`playbackApi.forSong`, then a seamless reload), as Studio does after an edit. The lessons that use `through` cover
  the part of it that needs no reload.
- *Listen everywhere* (Mastering: a phone, a car): the page has no way to make the song sound like a small speaker. A
  "phone speaker" switch would be a band-pass filter on the page's own output (Web Audio, beside the listening
  volume), not part of the mix.

**To be tuned by listening.** The knobs' step sizes, the Squeeze and Glue makeup and every lesson's starting changes
and ranges were set from the plugins' parameter ranges and the guide, not by ear: the local brain has no sample
library, so the lesson songs could not be played while they were written. Listen to each lesson's A/B and start
before relying on them.
