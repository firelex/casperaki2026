# Melody finding: a few key rules, cells from the real songs, one profile per genre

Date: 2026-12-08. Status: approved direction (owner), to start after the Schlager jumps and line-form work lands.

## Why

The Schlager work of 2026-12-08 (schlagerFeel, schlagerVariety, then jumps and line forms) made "If I could be boss"
"clearly better", but each fix added cost terms of its own. They now pull against each other: motif reuse, zigzag
lines and line endings missed their targets, and the weights are set by hand. Two Schlager-only marks plus a
sixteenths setting hold genre numbers in code, so porting to another genre means more parallel code paths.

Owner: "I would distill to the key rules to avoid brittleness. Using patterns of several notes is a good idea - it uses
what works without plagiarizing. And then the key statistical rules. I would also measure on what notes in which chords
we typically end. If you're unsure about which rules to cut/condense, you can create clones of the song - different
ones - and I can listen and tell you what's best."

## Goals

- **Cells as building blocks:** short pitch-and-rhythm patterns of several notes (about 3–6), mined from each genre's
  real songs, are what melodies are built from. They carry what works; the existing copy check (no 8 notes in a row
  from a known song) keeps them from plagiarising.
- **A short list of key statistical rules,** each measured from the genre's real songs and drawn per song as a chance,
  never a fixed average:
  1. register, and the lift from verse to chorus;
  2. jumps: size distribution, where they sit, and the step back after a large one (from the jumps measurement);
  3. line endings: which note of which chord a line ends on (chord function × chord tone or scale degree, by
     position in the section). This is new: measure it per genre;
  4. line form: how lines repeat (exact, near repeat or theme and response, sequence, new), as forms like A A' A B;
  5. rhythm: lead-ins before the bar, the share of each note length, and 2–3 rhythm cells per song;
  6. chord notes on the strong beats.
- **One code path, one data file per genre:** a script measures a genre's profile (the numbers above plus its cell
  library) from its real songs into a data file; the melody finder reads the profile. No genre-named marks in code.
- **A standing test per genre:** a table of real songs against many fresh songs (spread between songs, not only
  averages), so a change that helps one genre cannot quietly hurt another.

- **Rule weights drawn per melody:** each time a melody is chosen, every key rule's weight is drawn afresh (and a rule
  may sit out now and then), so songs lean on different rules and differ for that reason too (owner 2026-12-08: "We can
  also weight rules/cut rules differently each time a melody is generated to create a variety"). The draws are
  recorded with the melody, so a song regenerates as it was.

## Non-goals

- New genres' banks: growing the real-song libraries (the transcription pilot) is separate.
- Changing stored songs: their chosen melodies stay; a song changes only when its melody is redone.

## How the rules get cut

1. **Audit:** switch each current cost term off in turn on many fresh songs, and measure what moves against the real
   songs. A term that moves nothing is dropped; terms that do the same work are merged into one of the key rules above.
2. **Listening where numbers cannot decide:** clones of "If I could be boss" with a rule set each (same words, same
   arrangement, only the melody rules differ), for the owner to pick by ear.
3. **Port:** Schlager first (its marks become its profile, every song regenerating as before or marked as changed on
   purpose), then the other genres one by one with their profiles and their tables.

## Left to the builder

The cell length and how cells are joined into lines; the profile file format; which of the current Schlager terms map
onto which key rule. Each of these choices goes in the plan and is checked against the tables.
