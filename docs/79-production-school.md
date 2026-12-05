# 79. The Music Production school

A school on the start page, next to Piano and Drums. A pupil hears a real song, changes its mix with faders, Mute and
Solo, presses Check, and can ask a tutor. Volume 1 is "Listening and Balance" (12 lessons). The design is in
`docs/superpowers/specs/2026-12-05-production-school-design.md`.

## Where things live

- **Lessons:** `apps/web/src/schools/production/volume1.ts`.
- **Types and Check:** `lesson.ts` (a lesson, its examples and practice steps, `FADER_TRAVEL_DB`) and `check.ts`
  (`checkStep` runs a step's rules; `settingsInWords` describes the pupil's settings for the tutor). `partName.ts` gives
  the readable name of a part (PopStrings is shown as Strings); the page and the tutor both use it.
- **The page:** `apps/web/src/pages/ProductionLessonPage.tsx`. `lessonAudio.ts` plays the song with the mix applied
  live; `usePracticeMix.ts` keeps the pupil's settings per step. `TutorPanel.tsx` is the chat beside the practice.
- **Songs and takes:** `apps/brain/data/school-songs/` (one song file per lesson song) and
  `apps/brain/data/school-takes/` (the sung vocal takes). The brain installs the takes into `BRAIN_VOCAL_TAKES_DIR`
  when it starts.
- **The route and the tutor:** `apps/brain/src/assistant/schoolRoute.ts`, `POST /api/assistant/school-chat`.

## How to add a lesson

Add an entry to `volume1.ts` (or a new volume file) and keep these rules; `production-volume1.test.ts` checks most of them.

- Every step has a part that the pupil is not asked to change (an anchor part): the other parts are judged against it.
- A fader moves 24 dB up or down from where the step starts it (the slider is centred on the start). The pupil never
  sees a number, only the fader position.
- Every range must fail at the start: `checkStep(step, step.start)` must not pass. The test also builds a target from
  the middle of each range and expects it to pass.
- No dB number anywhere in text the pupil reads (theory, tasks, messages, labels). Use words.
- Theory comes only from the guide in `apps/brain/data/guide`. Do not add claims from elsewhere.
- Name parts by their lane name in controls and rules; the page shows them through `partName`. If a new lane has an
  ugly name, add it to the map in `partName.ts`. Never write a raw lane name (PopStrings, PluckedSynths) in pupil text.
- Every lane, section and song a lesson names must exist in its song file.

## How to add or replace a song

1. Make the song in Studio, with the owner's singers, so the takes are consented voices.
2. Export it: `scripts/export-school-song.ts <projectSongId> <lessonSongId>` in `apps/brain`, with `BRAIN_SONGS_DB_PATH`
   (the songs database that holds the project song) and `BRAIN_VOCAL_TAKES_DIR` (where its vocal takes are) set. It
   writes the song file and the takes into `data/school-songs` and `data/school-takes`.
3. Point the lesson's `song` at `<lessonSongId>`, check its lanes and sections, and commit the data.

## The tutor's rules

- It can read the song (five read-only tools) and cannot change anything.
- It never gives a number, a range or the rule's message. The page sends only the lesson's words, the song id, the
  pupil's settings in words, the controls the step offers in words ("Pad fader", "Bass mute"), and the last Check in words ("not checked yet", "the last check passed", "the last check
  did not pass yet"). The last Check counts only for the settings as they are now.
- It cannot hear the song, so it never says which part is wrong or too loud. It guides the pupil to listen and to say
  what they hear. The pupil has only the controls the step offers (most steps offer faders only), and the tutor suggests
  only those: it mentions Solo or Mute only when the step has them, and otherwise guides by moving one fader a little
  and listening. Lane names in the tutor's tool output are mapped to the readable names (PopStrings is Strings). When the last check passed, it says well done and suggests what to listen for next.
- Nothing is stored or logged: the chat lives in the page until it is closed, and the brain logs only the kind of error.

## Lesson songs and render seeds

The lesson songs carry no `renderSeeds` on purpose. Without them the engine seeds each instrument's section from the
song itself, so a lesson song renders the same each time. `renderSeeds` only reproduce an older engine's render.
