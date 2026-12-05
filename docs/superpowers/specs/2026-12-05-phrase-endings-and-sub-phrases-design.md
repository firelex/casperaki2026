# Phrase endings and sub-phrases

Date: 2026-12-05. Status: approved by the owner ("Sounds good").
Builds on `2026-12-04-catchier-melodies-design.md` and `2026-12-05-melody-styles-design.md`.

## Why

The owner, 2026-12-05:
- "we measured how often a style hits chord notes, etc. but I don't think we measured at the end of a phrase where it
  lands - base note, third, etc. The ending of phrases, particularly towards the end of a segment, is also important."
- "as we decide how to distribute stress patterns among notes, we should ask DeepSeek to split a sentence in
  sub-phrases, so we don't end up with long notes mid-phrase that make singing awkward."

## Goals

1. Line endings land where they land in each style's own songs: on the chord's root, third or fifth, or outside the
   chord, and on which scale degree. The last line of a section is measured apart from the others.
2. Long notes and rests sit at the ends of sub-phrases, never in the middle of one.

**This has failed if** songs start to sound alike, if a saved song changes, or if lyrics often fail to fit a melody.

## Approaches

- **Endings as a tendency (chosen).** Measure them from Hooktheory per style, put them in the score that chooses among
  candidate melodies, and repair a line's last note where cutting the melody to the words moved it. Gentle and random,
  as the owner prefers.
- Endings as a fixed rule (every section ends on the root): simpler, but every song would end alike.
- **Sub-phrases marked by the lyric writer (chosen).** The language model marks each line's sub-phrases with " / ".
  The marks are kept with the words and hidden wherever lyrics are shown or sung.
- Sub-phrases guessed from grammar in code: no model change, but unreliable on song lyrics.

## Phrase endings

- Measured per melody style (Catchy hook included) and per section type, from the Hooktheory songs each style is built
  from: the last sung note of each line, against the chord sounding under it (root, third, fifth, other chord note,
  outside), and its scale degree. Last line of a section apart from the rest. Only numbers are kept.
- The score rewards endings close to the style's shares. A styled chorus melody is used whole, so its endings are as
  written; the score applies where melodies are chosen and cut.
- Repair: when the cut moved a line's last note off the kind it had in the shape, it is moved to the nearest note of
  that kind within the range rules.

## Sub-phrases

- The lyric request asks the model to put " / " between sub-phrases: words that belong together and are sung in one
  breath ("I was wrong / a thousand ways"). The check refuses a line with a mark at its start or end, or two in a row.
- When words are fitted to notes, a note held a beat or longer, or a rest, falls only at a mark, a comma or dash, or
  the line's end. On the last word of a sub-phrase before a mark it is allowed; inside a sub-phrase it is forbidden
  (the owner accepted this choice).
- If a rhythm pattern cannot fit a line under that rule, the next pattern is tried; if none fit, generation stops with
  an error naming the section and line (no fallback).
- Lyrics without marks (older songs, typed lyrics) are fitted as today.

## Rules

- Saved songs do not change. Only songs made after this carry the new behaviour, behind a new generator mark.
- No fallbacks. Prompts in plain English.
- Hooktheory data stays outside the repo; its licence (CC BY-NC-SA 3.0) must be settled before a paid product.

## Left to the builder

Weights, the size of the repair search, the mark's storage, and how typed lyrics are shown with marks removed.
