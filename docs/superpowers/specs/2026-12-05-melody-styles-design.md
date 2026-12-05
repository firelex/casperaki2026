# Melody styles, starting with "Short and sweet"

Date: 2026-12-05. Status: waiting for the owner's approval. The owner approved the split into styles, their names and the order
("let's do it exactly like that"). "(My call)" marks everything else.
Builds on `2026-12-04-catchier-melodies-design.md` and `docs/77-catchier-melodies.md`.

## Why

Every genre now sings melodies in Dr. Luke's way. The owner likes them and wants other kinds to choose from. Casperaki is for
schools, so a style is named after what its tune does, which a student can listen for. Artists are only where it is measured.

## What the user gets

The New song dialog gets a melody style, separate from the genre:

| Style | What the tune does | Measured from | Songs |
|---|---|---|---|
| Catchy hook (standard) | few notes, lots of repetition | Dr. Luke | 47 |
| Short and sweet | short phrases, major keys, less repetition | The Beatles | 114 |
| One-line loop | one short line that keeps coming back | Calvin Harris, perhaps with Avicii and David Guetta | 22 and more |
| Growing tune | keeps developing instead of repeating | Queen and Disney | 54 |
| Smooth flow | a new tune each line, few jumps | ABBA | 12 |

**This design builds Short and sweet only.** The owner hears two songs before any other style is built. The dialog lists only
finished styles, each with one sentence on what to listen for. (My call)

## What sets Short and sweet apart

Choruses, measured in the Hooktheory data (verse and chorus are guessed from where they come in the song):

| | Beatles (45 songs) | Dr. Luke (17 songs) |
|---|---|---|
| Notes in two bars | 7 | 9 |
| Notes in a phrase (median) | 7 | 12 |
| Line 2 has line 1's notes | 19% | 45% |
| Line 3 has line 1's notes | 41% | 70% |
| The same note again | 26% | 34% |
| Range (semitones) | 13 | 11 |
| Minor key | 11% | 47% |

## Words belong to the style

A melody with 7 notes in two bars needs lines of about 7 syllables, and a tune that repeats less needs a chorus that repeats less.
Today the line lengths and stresses come from the genre, and the chorus always repeats whole lines. Short and sweet brings its own:

- **Line length and stresses:** measured from the Beatles melodies with the code that measured the other references. The Hooktheory
  data has almost no lyrics, so the stresses are those the melody gives its syllables: which notes are long or on strong beats.
- **How the chorus repeats:** lines 1 and 3 are the same in about 4 songs in 10. In the others, all four lines differ and only the title
  phrase comes back. The same line three times does not happen. (My call)
- **Subject and tone** still come from the genre.

## Approaches

1. **A style is a set of data beside the genre (chosen).** Its own targets, hooks, progressions and lyric habits; the choosing, repairing and
   scoring stay as they are. A new style is mostly new data.
2. **A genre per style.** No new choice to build, but every mix of genre and style would need a genre of its own.
3. **A new melody generator per style.** Most freedom, and the slowest to build and to keep working.

## How it works

- **Storage:** the style is stored with the song. A song without one is Catchy hook, so saved songs and today's new songs stay the same.
  An unknown style is an error.
- **Targets:** pitch, repetition and rhythm all follow the chosen style, in every genre. The genre still decides the production.
  The bubblegum, in between and edgy strategies apply to Catchy hook only. (My call)
- **Hooks:** about 60 new original choruses written to the style, checked by the existing copy check. Real tunes and lyrics never
  enter the repo, a bank or a prompt. (My call)
- **Chords:** the song draws from the major-key progressions already labelled for its genre. If a genre has too few, new ones are
  written and labelled. Dance and the recipes with a fixed chord loop keep it. (My call)
- **Edits:** Write lyrics, Change melody and New rhythm follow the song's style.
- **Casperaki Techno** has no melody style, because it keeps its older melodies.

## Success

- Over 50 generated songs, the averages for notes per line, repetition and range lie nearer the Beatles' numbers than Dr. Luke's.
- Two sung songs, one in Organic and one in Bright Pop, that the owner likes and can tell from Catchy hook. (My call)
- All existing tests and saved songs stay the same.

**Not included:** the other styles, lessons for schools, changing the style of an existing song, and changes to the singing.

## Before it is sold

The Hooktheory data is licensed for non-commercial use. Only measured numbers are used, but the licence needs checking before they ship
in a paid product, schools included.
