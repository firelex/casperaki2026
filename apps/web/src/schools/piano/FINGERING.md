# Fingering in the piano school

These are the school's rules for fingers, from the first exercise to the Pieces. The owner set them on 2026-12-07 for
volume 1 and widened them on 2026-12-20 for real pieces. The finger numbers are the same for both hands: 1 is the
thumb, 2 the index finger, 3 the middle finger, 4 the ring finger and 5 the little finger.

## Volume 1: one hand, one place

In volume 1 each hand stays in one five-finger position. `checks.ts` holds every exercise to that:

- **One finger to each key.** Each finger has one key, and every note is played by that key's finger.
- **Neighbouring keys.** Two neighbouring fingers sit on keys 1 or 2 semitones apart.
- **Steps only.** From one note to the next the hand moves at most one finger, until an exercise brings in leaps.
- **Every note shows its finger** above it on the score.

## Pieces: the hand moves

Real pieces leave the five-finger position, so their fingers are written the way a printed teaching edition writes them.

**Where a finger is written:**

1. **The first note of each hand.**
2. **Wherever the hand moves to a new place:**
   - the thumb passes under, or a finger crosses over the thumb;
   - the hand jumps after a rest;
   - the hand stretches or closes up;
   - the next phrase starts somewhere new.
3. **Every chord whose shape is new**, with one finger for each key. Repeated chords of the same shape need none.
4. **Wherever a child would most likely pick the wrong finger:** a black key, an awkward turn, the note after a
   crossing.

**Where none is written:** the notes in between, when they follow plainly from the last finger shown. For example, a
run of steps after "1" goes 2, 3, 4. A page with a number over every note is harder to read, not easier.

**How it is written in the ABC:**

- A finger is `!1!` to `!5!` in front of the note.
- On a chord, write one finger for each key, starting with the lowest key: `!1!!3!!5![CEG]` in the right hand,
  `!5!!3!!1![C,E,G,]` in the left. abcjs draws the first one lowest, so the numbers stand over their keys.

**What the fingers must obey.** `fingering.ts` checks these on every piece, and the tests fail on any break:

1. **First note.** Each hand's main voice starts with a finger.
2. **Whole chords.** A chord has a finger on every key, or on none, and never uses one finger twice.
3. **Chord order and stretch.**
   - In a chord the fingers run the hand's way: right hand 1 at the bottom, left hand 1 at the top.
   - No two fingers of a chord are further apart than the stretch table below.
4. **No hopping.** One finger does not play two different keys a step apart, one after the other (the next finger
   plays the next key). The same finger may take a jump of a fourth or more, or the first note after a rest: there the
   hand moves on purpose.
5. **Crossing.**
   - Fingers cross only with the thumb: the thumb passes under, or a finger goes over the thumb.
   - A crossing in a slur spans at most 5 semitones. Detached notes further apart than that are not a crossing: the
     hand jumps to a new place, and any finger may start there.
   - The fifth finger never crosses.
6. **Smooth reach.** Inside a slur, two notes in a row that don't cross lie within the stretch of their two fingers.

**The widest a child's hand reaches between two fingers** (semitones):

| Fingers | 1-2 | 1-3 | 1-4 | 1-5 | 2-3 | 2-4 | 2-5 | 3-4 | 3-5 | 4-5 |
|---|---|---|---|---|---|---|---|---|---|---|
| Semitones | 5 | 7 | 9 | 12 | 4 | 6 | 9 | 4 | 6 | 4 |

The checks only compare a fingered note with the note before it when that one is fingered too. The fingers in between
are left to the reader, as in a printed edition.

**Good habits** (not checked, but followed when writing):

- The thumb and the fifth finger stay off black keys unless the hand has no better choice.
- Scales and runs: the right hand's thumb passes under after 3 or 4 going up, and 3 or 4 crosses over the thumb going
  down. The left hand does the same in mirror.
- On a repeated key, change finger (3-2-1) only in quick notes. In slow notes keep the same finger.
- Choose the fingering that keeps the hand still longest: the fewest moves across a phrase, with each move at a breath
  or a rest where possible.
- Follow the composer's or editor's fingering wherever the source edition prints one (as in La Pastorale and the two
  pieces from the owner's books).
