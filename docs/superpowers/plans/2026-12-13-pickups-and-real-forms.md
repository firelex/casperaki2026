# Pickups and real-song forms (overnight 2026-12-13)

Owner's decisions (2026-12-13 evening):
- A pickup is a lead note sung up to one bar before its section. Stored as in legacy (casperaki2-engine-js
  MelodyClass._addUpbeat): in the section's bar 0 under a negative beat key ("-1.5"); as a flat note, start < 0. The
  engine already plays negative keys (Tonal.h: chord looked up at beat 0).
- The generator keeps real songs' pickups (precedents with `properties.start: 1`; precedents.ts step 5 drops them today).
- Genre forms come from the real songs' `"form"` (round 5), new songs only.
- Melody profiles rebuilt from the new transcriptions.

## Work
- A (agent): genre forms from real forms — genre-forms.ts, converter, tests.
- B (agent): convert.py + rebuild profiles + profile-table rows.
- C (main session): pickups.
  1. Data: lead notes may start in [-4, 0); schemas, bar keys, lyric lines, syllables, backings accept them.
  2. Generator: precedents keep bar 0 as pickup notes (new songs only, behind a mark).
  3. Editor: the piano roll's upbeat bar (a2cb70d3) takes draw/move/delete of this section's pickup notes; the
     previous section's notes stay greyed.
  4. Sing: a take whose first note is a pickup starts early; placement and lines follow.
  5. Chops, vocal FX, re-sing by line, note levels follow.
- Not deployed: owner checks in the morning.

## Rulings (decisions taken alone; listed to the owner in the morning)

1. **No pickup in the song's first section** (nothing comes before it). Pickups allowed by hand: up to a bar (4 beats)
   on played/sung melodies; up to 2 beats on generated (chosen) melodies. Cost if wrong: a pickup that should open the
   song cannot be drawn.
2. **Generated pickups up to 2 beats, weak syllables only, only where the real song's rhythm has one.** Most real
   pickups (about 85%) fall within 2 beats. A line that opens on a stressed word starts on the bar. Cost if wrong: fewer
   pickups than the real songs.
3. **Generated pickups only through lyrics first** (the recut of written words). A melody laid without words keeps
   starting on the bar. Mark `sectionPickups` on fresh songs only; older songs are unchanged.
4. **A melody repeated inside a long section** places its pickup again at the end of the bar before the repeat, and cuts
   short the note it runs into.
5. **Sing**: a section with a pickup is sung with a bar of lead-in; its take starts a bar early (`leadInBeats`).
6. **Add vocal FX skips sections whose take has a lead-in**, because effects are placed in seconds from the section start.
   The engine refuses effects on such a take. Fix later if wanted.
7. **Re-singing single lines is refused** when a section gained or lost a pickup since it was sung. Sing the whole
   section instead.
8. **Vocal chops** read a lead-in take from its section start (the pickup word is not chopped).
9. **Real forms** (forms agent): Other, Post-chorus and Instrumental count as break; Rap counts as verse; lengths are rounded to multiples of 4; songs with no chorus,
   key and metre changes are dropped; rock, urban and organicVibes have no forms; dance unused (EDM uses its recipe).
10. **Supermarket Flowers' bridge** is left out of the ballad bank (a wordless vocalise that blocked it): convert.py
   LEFT_OUT.
