# Catchier melodies

Since 2026-12-04, new songs choose their sung melodies from many candidates and follow the melody formula measured in Dr. Luke's
songs. The owner on the first songs with it: "The melodies are much better now", "the melodies and the rhythmic patterns are good".

Only songs made by `freshGenerateParams` carry the mark (`catchyMelodies` in their generator params). Older songs keep their
melodies, also when they are edited. Casperaki Techno keeps the older melodies, since it has no chorus to lift to.

Design: `superpowers/specs/2026-12-04-catchier-melodies-design.md`. The code is in `packages/arrangement/src/vocals/catchy/`.

## How a melody is chosen (`choose.ts`)

1. The chorus comes first. Its pitch and rhythm are **one hook of ours**; the hook is chosen by how well the words fall on its notes.
2. Every other section lays pitch shapes on rhythms, cut to the words.
3. Each candidate is repaired (`repair.ts`: clashes with the chords, jumps inside a line, the voice's range) and scored (`cost.ts`)
   against the genre's habits. The verse lies 3 to 5 semitones under the chorus.
4. One of the six cheapest is drawn at random. Its notes are kept in the song, so it stays the same when the banks grow.
   A melody that copies a transcribed song is thrown out (`copy-check.ts`).

Words come back with their tune: a chorus line that is sung again has the same notes.

## The formula

Measured in 47 Dr. Luke songs against all others in the Hooktheory data:

| | Dr. Luke | Everyone |
|---|---|---|
| Most-used note | 40% | 31% |
| The same note again | 36% | 23% |
| Notes on the 1st or 3rd of the key | 48% | 39% |
| Notes of the five-note scale | 89% | 81% |
| Line 3 has line 1's notes | 66% | 49% |
| A four-bar tune sung twice | 45% | 34% |
| Sixteenths | 7% | 14% |
| Range (semitones) | 11 | 14 |

In choruses, 43% of his long notes are outside the chord (30% for everyone): the tune stays in the key while the chords move.
Checked on 2026-12-05 with 15 more of his songs, found through Wikipedia's discography and not used for the formula: the pitch and
repetition habits came out much the same (most-used note 44%, same note again 38%, line 3 like line 1 74%, range 11). Sixteenths did
not (14%, like everyone). Adding them to the 47 hardly moves the averages, so more of his songs would not change the formula.

Lead-ins before beat 1 and phrases that end on the 1st or 3rd of the key are ordinary pop habits, not his.

The targets the generator aims for (`data/vocals/habits.json`) come from about 25 of his songs, where the sections could be told apart.

- **Pitch:** his habits hold for every genre.
- **Rhythm:** fully his in Casperaki Pop, looser in the others (`formula.ts`, `rhythmCloseness`). A new genre needs a value there.
- **Hooks:** 120 were written to the formula (`data/vocals/hooks-catchy/formula-*.hooks`). They are preferred, not the only ones.
- **Chorus words** (`apps/brain/src/lyrics/genreHabits.ts`): ABAB for 65% of songs, AAAB 20%, AABA 15%, by the song's seed.
- **Older recipe rules give way** (owner: "The new rules trump everything"): Casperaki Pop's short second lines, and Dance's simple
  hooks, Schlager choruses and chant brief. Songs made before keep them.

## Melody styles

The New song dialog offers a melody style beside the genre. "Catchy hook" is everything above and the standard; the others are named
after what their tune does and measured in other songs (design: `superpowers/specs/2026-12-05-melody-styles-design.md`):

| Style | Measured in | Chorus line 3 repeats line 1's notes |
|---|---|---|
| Short and sweet | the Beatles, 114 songs | 34% |
| One-line loop | Calvin Harris, 22 | 77% |
| Growing tune | Queen and Disney, 54 | 27% |
| Smooth flow | ABBA, 12 | 44% |
| Schlager | our Schlager bank, 28 songs | 27% of ours (the bank: 22%) |

The style is the generator param `melodyStyle`; a song without it makes exactly the melodies it made before. Casperaki Techno has none.
Schlager is the standard for Schlager songs made with phrasing (below) and can be picked in other genres.
A style has, and cannot be built without:

- **Habits** (`data/vocals/melody-styles.json`, numbers only): melody, rhythm, how often it is in minor, and its lyric habits: line length,
  lead-ins, which neighbouring lines are stressed alike, and how often each chorus form comes (`apps/brain/src/lyrics/genreHabits.ts`).
- **60 melodies of ours** (`data/vocals/hooks-styles/<style>.hooks`). A chorus is one of them whole, from a random half of the 30.
  Checked on 2026-12-05 against all 23,833 melodies of the Hooktheory data: none has 8 notes in a row like any of them.

To add one: a name in `packages/song-schema/src/melody-styles.ts`, its artists in `hooktheory.py`, then `build-styles.ts`, the melodies, and
`build-style-hooks.ts` (`--check <style>` shows how close the melodies are).

## Phrasing

Songs made since 2026-12-05 carry the generator mark `phrasing` (design: `superpowers/specs/2026-12-05-phrase-endings-and-sub-phrases-design.md`).
The precedents' habits replace our fixed rules; older songs make exactly what they made before.

- **Who learns from what:** pitch and endings from Dr. Luke's songs (Catchy hook) or the style's own songs; rhythm from the style's songs or
  the genre's rhythm bank, only from precedents within 15 bpm of the song's tempo (half and double tempo count). With fewer than 5 such
  songs, notes per bar and sixteenths are not compared.
- **Measured** (`scripts/melody-reference/build-phrasing.ts` → `data/vocals/phrasing.json`, numbers only): how each line ends on its chord
  (root, third, fifth, other chord note, a colour note, a note leaning onto the next chord note, or one arriving early for the next chord),
  how held notes inside lines sit, steps and leaps, and each precedent section's rhythm with its tempo.
- **Drawn, not pushed to the commonest:** each line draws the kind it ends on and each held note whether it may sit off its chord, at the
  measured shares (`cost.ts drawPhrasing`, `repair.ts`); each line draws whether it may run four or more eighths in a row (`recut.ts`).
  A repeated line takes its first line's draws.
- **Sixteenths** are allowed for two unstressed syllables (owner: "we may have to put it back"): `SIXTEENTHS_ALLOWED` in `recut.ts`.
- **Sub-phrases:** the lyric writer puts " / " between the parts of a line sung in one breath; the marks are stored apart from the words
  (`params.subPhrases`, `vocals/sub-phrases.ts`). A note of 1.5 beats or more, or a rest of half a beat or more, falls only at a
  sub-phrase's end, a comma or dash, or the line's end. A line whose word count changes loses its marks.

What it did (40 Bright Pop and Organic songs, 112 bpm):

| | before | with phrasing | precedents |
|---|---|---|---|
| Chorus last line ends off the chord | 0% | 31% | 40% |
| Held notes off the chord (line endings included) | 22% | 40% | 27% |
| Eighth notes | 67-74% | 51-54% | 41-63% |
| Lines with 4+ eighths in a row | 42-53% | 4-19% | 10-57% (by genre) |
| Sixteenths | 0% | 13-14% | 0-32% |

Leaps over a fourth stay rarer than in the precedents (they come from the melody shapes, which seldom leap); the repair no longer forbids them.

## Changing it

- **Weights:** the constants at the top of `choose.ts` and `cost.ts`.
- **Hooks:** edit or add a file in `data/vocals/hooks-catchy/`, then run
  `pnpm -C packages/arrangement exec tsx scripts/build-catchy-hooks.ts`. It checks every hook.
- **Progressions:** `packages/arrangement/data/progressions.json`, labelled by genre, section type and strategy.
- **Habits:** `packages/arrangement/scripts/melody-reference/README.md`.
- **Listening:** `scripts/listening-brain.sh` starts a brain of its own on port 16599, `scripts/listening-songs.mjs` makes sung songs
  on it and `scripts/songs-to-app.mjs` adds them to the app.

## The Hooktheory data

The data set (26,175 sections, licence CC BY-NC-SA 3.0: not for commercial use) stays in `~/casperaki-data/hooktheory`. Only measured
numbers are in this repo. Check the licence before they ship in a paid product; selling to schools may count as commercial use.

Verse and chorus are guessed from where a section starts in the song (13 of 14 right where checked), and many credits are from memory.
