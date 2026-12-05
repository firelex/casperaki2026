# Phrasing: endings, pitch rules, rhythm and sub-phrases learned from the precedents

Date: 2026-12-05. Status: approved by the owner in conversation (decisions quoted below).
Builds on `2026-12-04-catchier-melodies-design.md` and `2026-12-05-melody-styles-design.md`.

"(My call)" marks decisions the owner has not made.

## Why

The owner, 2026-12-05:
- "we measured how often a style hits chord notes, etc. but I don't think we measured at the end of a phrase where it
  lands - base note, third, etc. The ending of phrases, particularly towards the end of a segment, is also important."
- "we should ask DeepSeek to split a sentence in sub-phrases, so we don't end up with long notes mid-phrase that make
  singing awkward."
- "using the stress pattern of the lyrics to define the rhythm is good, but it can and often does lead to just a series
  of eighth notes, whereas there may be more interesting ways to distribute a rhythm."
- "We need to create a new category called Schlager, using our existing precedents, and go through the entire analysis."
- "if the precedents end on non-chord notes, we should understand how and imitate that." "I would extend the analysis
  beyond the final note of a segment. If we can glean rules from the precedents, those should trump our old rules."
- "Schlager style is standard for Schlager songs but can also be picked for others."
- "Let's try to relax the 16th notes rule but we may have to put it back."
- "notes per bar ... should always be seen in the context of the song's original bpm. If a particular genre has say 8
  notes per bar we should apply that rule only if the song to which it is applied is in the same bpm range."

## What the precedents show (measured 2026-12-05)

Hooktheory songs of the styles and Dr. Luke (1,587 line endings, 4,128 held notes), and our banks:

- **Line endings:** 22% outside the chord: a held colour note (the chord's 6th, 9th, 4th or 7th) 41%; the chord changes
  under the note to one it belongs to 37%; a step to a chord note right after 12%; arriving up to a beat before the chord
  it belongs to 10%. A line's ending is its last note before a breath (a rest of half a beat), or its longest note
  without one; a short note in a section's last beat is the next section's pickup.
- **Held notes (a beat or more):** 27% outside the chord (colour 40%, resolving by step 38%, chord changing under it
  22%). Our repair allows none.
- **Leaps over a fourth:** 6.5% of steps inside phrases; 47% land off the beat (we require a stressed note); 22% turn
  back by step (we require it); 22% jump straight back (we forbid it).
- **Rhythm:** precedents have 41-63% eighth notes, 10-53% of lines with four or more eighths in a row, 6-15% dotted
  notes, 2.7-3.2 note lengths per line, 0-32% sixteenths. Our sung melodies, in every genre alike: 67-74%, 42-53%,
  5-7%, 2.4-2.6, and no sixteenths. Schlager differs most (11% of lines with runs, against our 47%).

## Goals

1. Line endings, and every note, sit on or off the chord as the style's (or genre's) precedents do, in the ways they do.
2. Leaps and steps follow the precedents, which replace our fixed rules.
3. Rhythms come close to the precedents' habits for the song's genre and style, at the song's tempo: fewer even runs of
   eighths, more dotted and held notes, sixteenths where the precedents have them.
4. Long notes and rests at the ends of sub-phrases, never inside one.
5. A fifth melody style, Schlager, from the Schlager bank: the standard for Schlager songs, pickable in other genres.

**This has failed if** songs start to sound alike, if a saved song changes, if lyrics often fail to fit a melody, or if
the singing gets worse (then the sixteenths go back first).

## Approaches

- **Learn tendencies from the precedents and draw them at random (chosen).** Each measured habit becomes a share that
  candidates are drawn and scored toward. Matching shares rather than pushing every candidate to the most common
  case keeps variety (pushing to the most common ending put 55% of Short and sweet verses on the root against 40%).
- Fixed rules, re-tuned: simpler, but every song alike, and the owner wants the precedents to decide.
- **Sub-phrases marked by the lyric writer (chosen)**, rather than guessed from grammar in code.

## Who learns from what

| Melody style | Pitch and endings from | Rhythm from |
|---|---|---|
| Catchy hook (standard; not for Schlager) | Dr. Luke's Hooktheory songs | the song's genre bank, at its tempo |
| Short and sweet, One-line loop, Growing tune, Smooth flow | the style's Hooktheory songs | the style's songs, at the song's tempo |
| Schlager (standard for Schlager) | the Schlager bank (it has chords) | the Schlager bank, at the song's tempo |

A style picked for another genre brings its own rhythm habits. (My call)

## Pitch: endings and held notes

- Kinds of note against its chord: root, third, fifth, other chord note, colour (held, 2nd/9th, 4th, 6th, 7th, not
  resolved), leaning (resolves by step to a chord note next), early (the chord changes under it to one it belongs to, or
  it arrives up to a beat before that chord). Measured for line endings (a section's last line apart) and for all held
  notes, per style and section type.
- Each line draws the kind of its ending, and each held note is allowed outside the chord, at the measured shares. The
  repair keeps the drawn kinds and the score rewards them.
- Steps and leaps: the size of steps inside phrases, and for leaps over a fourth whether they land on the beat, turn
  back by step or jump back, measured per style; the repair's fixed rules become costs against those shares. The
  widest step stays the widest the precedents sing (an octave and a semitone). (My call)

## Rhythm

- Measured per genre bank and per style, with each precedent's tempo: notes per bar, eighth notes, lines with four or
  more eighths in a row, dotted notes, held notes, sixteenths, note lengths per line, notes held over a beat.
- A song uses only precedents whose tempo is within 15 bpm of its own (a precedent's half or double tempo counts when it
  is in the range). With fewer than 5 such songs, density measures (notes per bar, sixteenths) are not applied to it;
  the others still are. (My call on the numbers)
- The recut and the choice of rhythms score toward these: a stressed syllable may take a dotted or held note, two
  unstressed syllables may share a beat as sixteenths.
- **Sixteenths are allowed** (owner: "we may have to put it back"): one switch in the code turns the old rule back on.

## Sub-phrases

- The lyric request asks the model to put " / " between sub-phrases ("I was wrong / a thousand ways"). The check refuses
  a mark at a line's start or end, or two in a row.
- The marks are stored apart from the words (stored lyrics never contain "/"), so display, singing, video and rap never
  see them.
- When words are fitted to notes, a note held 1.5 beats or longer, or a rest of half a beat or longer, falls only at a
  mark, a comma or dash, or the line's end (forbidden inside a sub-phrase, as the owner accepted).
- A word edit that changes a line's word count drops that line's marks.

## Schlager style

- The full analysis of the other styles on the Schlager bank (78 sections, 28 songs): measures, lyric habits and chorus
  forms, endings, held notes, leaps, rhythm.
- About 60 original melodies written after them (as for the other styles), checked against the bank for copies (8 notes
  in a row).
- The New song dialog offers it in every genre except Casperaki Techno; a Schlager song without a picked style is
  Schlager style.

## Rules

- Saved songs do not change: everything is behind a new generator mark `phrasing` on fresh songs.
- No fallbacks. Prompts in plain English. Hooktheory data (CC BY-NC-SA 3.0) stays out of the repo; only numbers enter it.

## Order of work and listening

1. Measurements (endings, held notes, leaps, rhythm with tempo), Schlager included.
2. Pitch: endings, held notes, leaps from the measurements.
3. Rhythm and sixteenths.
4. Sub-phrases (arrangement, then the lyric writer).
5. Schlager style.
6. Songs to hear: one Organic and one Bright Pop in Catchy hook, two Schlager songs, and one song in each other style.

## Left to the builder

Weights, the repair search, storage of the marks and the measurements, and file layout.
