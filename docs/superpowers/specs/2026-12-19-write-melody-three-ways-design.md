# Write melody three ways, and a quick song without a melody

Owner's request, 2026-12-19, following docs/superpowers/specs/2026-12-18-ai-songwriting-design.md.

## Intent

- New song keeps a quick way to a song **without** a melody (backing only, Vocal track empty, as before 2026-12-18).
- The Vocal track's **Write melody** offers the same three ways as New song: **Casperaki**, **AI**, **Hum**.

## Found while looking

New song's Casperaki choice says "Casperaki writes the melody along with the song", but the brain still starts every
Casperaki song with empty vocal tracks (`VOCAL_MELODY_PARAM: false` in `POST /api/songs`). Only AI songs start with a
melody. This design fixes that.

## Approaches for AI on an existing song (picked: 2)

The AI songwriter (ACE Music Flash) cannot write a melody over given chords: it always writes its own chords, and its
section lengths are often a few bars off the song's.

1. Keep everything; fit the AI's tune into the song's bars and move clashing notes onto the song's chords. The backing
   stays; the tune loses its shape where it clashes.
2. **Keep the form; take the AI's chords in the rewritten sections** (picked by the owner). The backing plays the new
   chords with the same sounds and patterns; melody and harmony fit as the AI wrote them. Section lengths stay: the AI's
   bars are cut or repeated to fit. Hand edits to the notes of chord tracks in those sections are replaced.
3. Take the AI's form too. Most AI-like, but the biggest change to a song already shaped.

## New song

Creativity has four choices (owner 2026-12-19: two Casperaki options, not a tickbox):

- **Casperaki (backing track and melody)**, first and chosen at first (my call): the song shows the melody the
  generator wrote (no `VOCAL_MELODY_PARAM: false`).
- **Casperaki (backing track only)**: today's quick song, Vocal track empty. Start empty is offered here (my call: an
  empty song has no melody either).
- **AI**, **Hum**: as built on 2026-12-18.

`POST /api/songs` takes `melody: boolean` (absent means false, so other callers keep today's behaviour).

## The AI's rhythm is recut to the words (owner 2026-12-19)

As lyrics-first songs do today (docs/superpowers/specs/2026-11-27-lyrics-first-singing-design.md), the AI's vocal
rhythm in each sung section is the pattern the words are recut onto (`notesAsPrecedent` → `recutRhythm`): one note per
syllable, a line per two bars, the AI's rhythm kept wherever it already fits the words. Each new note takes the pitch
the AI sings at its start (the AI note sounding then, else the nearest one). This applies to the AI's melody in New
song too, and ends the 2026-12-18 gap of notes without words (rock: about two notes a syllable). New words written
later (Write lyrics) are recut from the same AI rhythm, as for any lyrics-first song.

## Write melody

The Vocal track's Write melody opens one dialog: **Creativity** (Casperaki, AI, Hum, the same labels and blurbs as
New song, AI and Hum only for the genres New song offers them), then the sections:

- Casperaki and AI: the kinds of section, as today (the right-clicked kind ticked; every section of a kind shares its
  melody). On a song whose Vocal track is still empty, Casperaki shows the melody everywhere, as today.
- Hum: one kind of section (the right-clicked one's at first), because you hum one section at a time.

### Casperaki

Unchanged (`writeMelody` edit).

### AI (background task `aiMelody` on the song; progress window as New song's)

1. **Writing lyrics**, only for chosen kinds without words: the lyric writer, as in the New song AI journey. Chosen
   kinds with words keep them, and the AI writes its melody to them (my call: the words were written for this song).
2. **AI is writing the melody and chords**: the whole song's words as a tagged sheet in the song's section order,
   in the song's key and tempo (as New song).
3. **Reading the score**: as New song (2/4 read in pairs).
4. **Fitting it to the song**: for each chosen kind, the AI's first section of that kind (verse: the first verse) is
   matched by kind; a chosen kind the AI did not write fails the step, naming the kind. Each of the song's sections of
   that kind gets that AI section fitted to its length, at bar lines: longer, cut at the end; shorter, its bars again
   from its start until full. Its chords go in the `chords` param and its vocal line in `playedMelody` for those
   sections; the words are refitted onto the notes (`refitLyrics`). The score must be in the song's key (it was asked
   for it): a different key fails the step, naming both. The vocal rhythm is then recut to the words (above).
5. The backing tracks that play chords are regenerated in those sections and spliced in, so they play the new chords
   (the sounds and patterns stay); parts that follow the melody are refollowed, as Write melody does today. Sung takes
   in those sections go stale, as with any new melody.

The task's result goes into the working song the way Write lyrics' does (when playback stops).

### Hum (in the editor): the Hum a song page's way of working (owner 2026-12-19)

As built: Write melody → Hum opens the Hum a song page itself for the song's kind (`/hum?song=<id>&type=<kind>`, the
song saved first), as New song's Hum does, so its code is the page's own. Only the click is offered (the hum must be at
the song's tempo); Free is hidden there.


1. **Recording** panel: Click (count-in and click at the song's tempo) or Free, Record and Stop, as on the page.
2. **Your melody**: "Listening to your hum" while it is transcribed, then the hummed bars and their completion in the
   page's piano roll and score, with its versions to choose from, note edits, Undo and Play. The completion is written
   over the song's own chords for that section (the Hum service's `complete` with those chords), so the hum page's
   chord choices are not shown: the section keeps its chords (my call, as approach 2 keeps the form).
3. **Use this melody**: the 8 bars become the melody of every section of that kind (a section of 16 bars takes them
   twice, one of 4 the first 4); the words are fitted onto the notes (`refitLyrics`). The window's progress steps are
   the page's: "Transcribing your hum", "Completing the melody: version n of 3", "Writing it into the song".

The Hum a song page's code (recorder, piano roll, versions) is shared, not copied.

## Not in this version

- Cancel in the progress windows.
- The AI's own form in an existing song (approach 3).
- Hum over several sections in one take.

## As built (2026-12-19)

- AI: the AI's form is matched by kind; sections of a kind with the same length share one chord fit. Tried with the real
  AI on Bright pop, Rock and Ballad: 30–39 s with words given, every sung note with a word.
- A lyric sheet where every part has the same words makes the AI merge sections (an 89-bar chorus): real lyrics differ
  between parts, so this only bit a test.

## Left to the builder

The splice of chord tracks per section (which tracks count as chord tracks: those whose notes follow the chords
param), the tagged sheet's handling of sections without words, how the AI's rhythm is stored so later words are recut
from it, and the hum completion for a section with chords other than the 16 half-bar grid (a chord per beat cut to
half bars).
