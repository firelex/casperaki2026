# Catchier melodies: cut many, keep the best

Date: 2026-12-04. Status: draft, waiting for the owner's approval.
Builds on `2026-11-27-lyrics-first-singing-design.md`, whose rules for words on notes all still hold.

"(My call)" marks decisions the owner has not made; they can correct any of them.

## Why

The owner, 2026-12-04: "our melodies are often not catchy enough and its rhythmic patterns work better with some genres
than others. Because of all of this, the SoulX model doesn't always work equally perfectly."

What works stays: a progression with a melodic shape, then the lyrics, then a melody cut from the shape to fit them. The
lyrics are generally good. Patterns "worked wonders for the production", and the owner wants the same here: "a very fast
system that works".

Measured on the 22 saved songs with lyrics-first words (mostly Dance and Casperaki Pop, some of them versions of one
song; notes as transcribed from the singing) and on the melodies in our banks:

| | Our songs | Transcribed hits |
|---|---|---|
| Chorus average pitch above the verse (median) | 0 semitones | 4 (Dr. Luke bank, 11 songs; Schlager bank, 20 songs) |
| Chorus line 3 repeats line 1's pitches | 43% | 65% (Dr. Luke bank) |
| Steps larger than a fourth, verses | 5.0% | 2.5% (our hand-written hooks), 4.3% (Dr. Luke bank) |

Causes found in the code:

- `drapeInOrder` (`vocals/precedents.ts`) spreads the shape's notes over however many syllables a line has. Notes are
  skipped or doubled differently in each line, so repeated lines stop matching and new jumps appear.
- Nothing checks the chorus after that, and the other sections only get `smoothReturns` (`vocals/fit.ts`).
- Each section type's melody is chosen alone. Nothing compares the chorus with the verse.
- In most genres the sung sections drop the progression drawn for them and play the borrowed melody's chords
  (`writeVocals`). Dance and the recipes with a chord loop are the exception: there the melody is fitted to the chords.

## Goals

1. Melodies people remember: a short idea that clearly comes back.
2. The chorus lifts above the verse.
3. Every melody is singable after it has been cut to the words.
4. Melodies and lyric rhythms that suit the genre.
5. Hundreds of progressions, labelled by genre, that sung sections really play.
6. Fast: choosing the melodies for a whole song adds at most 2 seconds. One cut takes about 4 ms (median of 60).

**Not included:** changes to SoulX or the Sing task, composing melodies from rules, a language model writing a melody for
each song, rap, and hummed choruses (their pitches stay the user's).

**This has failed if** songs start to sound alike, if a melody copies a known song, or if a saved song changes.

## Approaches considered

1. **Cut many, keep the best (chosen by the owner).** Today's process, run on dozens of shape and rhythm pairs per
   section, repaired, scored, and drawn at random from the best few. It is only as good as its scoring, so the owner judges by
   ear. Chosen because pattern-based generation has worked for the production and is fast.
2. **Compose from rules.** Closest fit to the words, most control. The earlier algorithmic melodies (Melody Sauce) were the ones
   the owner disliked.
3. **A language model writes each melody.** Most surprising. Slower per song, uneven, and it needs the same checks anyway.

## How a song gets its melody

1. **Progression.** When the song is made, each section type draws a progression from the bank among those labelled for
   the genre and the section type. The whole arrangement is written over it, and sung sections keep it. Dance keeps its
   one loop for the whole song, so its drop still fits the chorus melody it repeats. (My call)
2. **Lyrics.** Written as now, with the genre's lyric habits in the request to the language model.
3. **Candidates.** For each section type, draw shapes and rhythms from the genre's pools, cut each rhythm to the words
   (`recutRhythm`) and lay each shape on it, fitted to the section's progression. Shapes and rhythms stay independent.
4. **Repair.** Fix each candidate (below).
5. **Score and draw.** Score the candidates against the genre's habits and draw one at random from the best few.
   Chorus first, then the verse, pre-chorus and bridge, which are scored against the chosen chorus for the lift. A
   candidate that copies a transcribed song is thrown out (see "The banks").
6. **Store.** The chosen notes are stored in the song's generator parameters, as the recut rhythms are today, so a song
   regenerates the same after the banks grow.

Before a song has lyrics, its melody is chosen the same way without the cutting. (My call)

**Change melody** and **New rhythm** draw again from the candidates and keep the other half, as now. Neither changes the
chords any more: today Change melody replaces the section's chords and every track in it. Changing the words cuts again.

### Repair after the cut

In this order:

- **Bring back the hook.** Lines that repeat in the shape repeat in the cut melody: where line 3 echoes line 1's rhythm, it
  takes line 1's pitches, with the line's ending free to differ. A lyric line sung twice gets the same notes unless the
  progression under it makes a held note clash.
- **Fit the chords.** Held notes (a beat or longer) belong to the chord. Short notes may pass.
- **Remove jumps.** Inside a line, no step larger than 9 semitones. A step larger than a fourth must land on a stressed
  syllable, and the melody must turn back by step after it. No leap away and straight back. Jumps between lines are allowed
  up to an octave. Move the fewest notes that fix it.
- **Keep to the range.** The existing range and the genre's own ceiling (Dance: the chorus stays at or under its current
  highest note). When the ceiling leaves no room for the lift, the verse goes lower. Whole lines move or another shape is
  taken; notes are never flattened against a ceiling.

### What the score rewards

- the words' stresses on strong notes (today's `recutFit`)
- repetition close to the genre's habits: neither random nor the same line all the way through
- a chorus averaging 3 to 5 semitones above the verse, with the song's highest note in the chorus
- the genre's note density, share of off-beat notes, and space at line ends
- a mix of line starts: on the beat, after it, and before it, in the genre's proportions
- few repairs: a candidate that needed heavy mending scores lower

**Check on the score itself:** transcribed hits, scored in their own genre, must on average beat our 22 saved songs. If they
do not, the score is wrong and is fixed before anyone listens.

## Three strategies

Each strategy changes the scoring targets and which shapes and progressions are preferred.

| | Bubblegum | In between | Edgy |
|---|---|---|---|
| Repetition | the title phrase on the same notes every time | one clear idea, varied | a short figure repeated like a chant |
| Movement | small steps, wide overall, chord notes | steps with one signature leap | narrow range, few pitches |
| Rhythm | mostly on the beat | mixed | after the beat, syncopated |
| Progressions | major, familiar | familiar with one surprise | minor, few chords |

- **Dance and Schlager:** always bubblegum.
- **Bright Pop and Casperaki Pop:** drawn per song, so part of them is bubblegum. Equal chances to begin with. (My call)
- **Casperaki Pop – Bubblegum:** always bubblegum. (My call)
- **Casperaki Pop – Candidate, Rock and Urban:** edgy. **Ballad, Organic and Latin:** in between. (My call)

The strategy is drawn once per song and covers every section.

**Casperaki Techno keeps today's melodies.** It has no chorus to lift to. (My call)

## Where the habits come from

The owner's references: Dr. Luke, Max Martin, Ed Sheeran, David Guetta.

| Writer | Genres | Already transcribed |
|---|---|---|
| Dr. Luke | Casperaki Pop and its variants | melodies and rhythms |
| Max Martin | Bright Pop | melodies and rhythms |
| Ed Sheeran | Organic, Ballad | almost only rhythms |
| David Guetta | Dance | three songs |

Schlager learns from its own 28 songs. Latin, Rock and Urban learn from the rhythm banks they already have. (My call)

Four more recordings each are analysed for Sheeran ("Shape of You", "Perfect", "Shivers", "Bad Habits") and Guetta
("Titanium", "Without You", "When Love Takes Over", "Memories"). (My call) The method is the one used for the drum
references: separate the voice, transcribe it, lay it on the beat grid.

Only numbers are kept, per genre and section type: note density, off-beat share, line starts, space, repetition of rhythm,
pitch and words, syllables per line, range and lift. The recordings, tunes and lyrics of these songs never enter a bank, a
prompt or the repo. Existing banks stay as they are. "Whole" melodies from real songs are still never sung.

## The banks

- **Progressions:** about 300, up from 79 entries (74 different). Each has its chords as numerals, its section types, its
  genres (usually several) and its strategies. The present entries are labelled and kept. Dance's chord loops join the
  bank labelled Dance. The other recipes with a chord loop measured from a reference song keep it. (My call)
- **Shapes:** new hooks written by Claude, in the existing `.hooks` format, with the strategy as a new label. About 400:
  10 for each section type (verse, pre-chorus, chorus, bridge) in each of ten groups. The groups are pop in all three
  strategies (shared by Bright Pop and the Casperaki Pop genres), Dance, Schlager, Rock, Urban, Ballad, Organic and Latin.
  The 738 existing hooks get a strategy label too. (My call) They are original.
- **Copy check:** the transcribed songs still supply shapes, and bringing the hook back could make a melody sound more like its
  source. So every new hook and every candidate melody is compared with all transcribed songs, and thrown out when 8 or
  more notes in a row match in both intervals and rhythm. (My call)
- **Lyric rhythms:** the existing rhythm banks and hooks, chosen by genre habits instead of evenly.

New entries never change saved songs.

## Lyrics by genre

The habits become plain-English instructions for the lyric writer, through the recipe's existing `lyricBrief`: how long
lines are, how much space is left, how often a line or the title comes back, and whether lines share a stress pattern. The
existing checks enforce what they can count. Dance keeps its chant-like chorus.

## Rules

- **Saved songs do not change.** Only songs made after this carry a new generator mark, as `recipeLessons` does. Write lyrics,
  Change melody and New rhythm on an older song work as they do today, chords included. (My call)
- **Gentle and random:** lessons are tendencies. Variety is what the owner values.
- **No fallbacks.** If no candidate can be repaired, generation stops with an error naming the section and what failed.
- **Word rules stay:** nothing faster than an eighth, exact stress, the length rules, the rests.

## Order of work and listening

1. Habits and the score, with its check.
2. Candidates, repair and lift, using the shapes we already have.
3. Labelled progressions, kept by sung sections.
4. New hooks, strategies and lyric habits.

After step 2 and again at the end, the owner gets one new sung song each in Casperaki Pop, Bright Pop, Dance and Organic to
judge by ear. No side-by-side versions unless the owner asks.

## Left to the builder

The number of candidates, the weights, the size of "the best few", file layout, and how the repair searches for the fewest
changed notes.
