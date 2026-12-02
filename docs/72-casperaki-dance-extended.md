# 72 — Casperaki Dance – Extended

Owner, 2026-12-02: "add a new casperaki-dance-extended genre for longer club songs ... I'm not familiar with
form/structure style conventions there", then "Do Dance Extended". The recipe is `casperakiDanceExtended` in
`packages/song-schema/src/genres.ts`: EDM's club rules (docs/71: drums, fitted bass, instrument picker, stabs, drop
run-up, vocal chops, mastering) in the form of an extended club mix.

## The conventions it follows

An extended (club) mix is what a DJ plays: 6-8 minutes at 122-128 BPM, built in 8, 16 and 32-bar phrases, with a DJ
intro and outro of beat and bass (no chords) to mix in and out of, a long breakdown in the middle and a second, longer
drop. Vocals are fewer than in the radio edit: here the verse, build and sung chorus are sung and the drops are chops.

## Forms (one drawn per song, about 6-7.5 minutes at 124-128 BPM)

| Form | Bars |
|---|---|
| A | intro 32, verse 16, build 8, chorus 8, drop 32, breakdown 16, build 8, chorus 8, drop 32, outro 32 |
| B | intro 32, verse 16, build 16, chorus 8, drop 32, breakdown 32, build 16, chorus 8, drop 32, outro 32 |
| C | intro 16, verse 16, build 8, chorus 8, drop 16, verse 16, build 8, chorus 8, drop 32, breakdown 16, drop 16, outro 32 |

Sung section types keep one length within a form (lyrics are written per type).

## What differs from EDM

- `partsPlan: 'clubExtended'`: the intro and outro are drums and bass (sometimes the pluck), no chords
  (`selection/club-parts.ts`).
- The intro's and outro's bass is a club line fitted to their beat (offbeat, rolling, gaps or kick-locked).
- Chords: a section longer than the verse or chorus it copies its chords from (a 32-bar intro) repeats them to its own
  length; it was cut short before (`chords/index.ts derivePass2`). Every genre with such sections benefits.
