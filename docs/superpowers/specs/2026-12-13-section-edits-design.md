# Per-section edits in the sequencer: scope dialog, Drum pattern, New fill, Add here, Mute and Delete

Owner 2026-12-12/13. Agreed in conversation; this writes it down.

## Intent

The sequencer's right-click menu acts mostly on whole tracks. The owner wants to shape single sections, for one
section or for every section of its kind:

- choose the drum pattern of a section (the generator's overrides: four on the floor, hi-hat only, ...);
- roll a new drum fill for a section;
- put a track into a section where it is silent (a synth in the intro, wanted in the verses too);
- mute or delete a clip, here or in every section of its kind.

## Creative constraint (owner)

A track's pattern stays one pattern. **New pattern and Change sound stay whole-track.** Sections differ only through
overrides (the drum pattern choices), fills, and whether a track plays there.

## The scope dialog (shared)

Right-clicking a section of kind K (verse2) and choosing a per-section action asks:

- **verse 2 only**
- **all verses (N)**
- for Delete only: **the whole track**

When the song has only one section of that kind, the scope question is skipped (Delete still asks clip / track).
A kind is the section name's leading letters (verse2 → verse, preChorus1 → preChorus).

## The actions

1. **Drum pattern…** (Drums track, on a clip). A list: as generated, four on the floor, four on the floor + clap, one on
   the floor, one on the floor + clap, bass drum only, no bass drum, bass drum + snare only, hi-hat only, percussion
   only, a second pattern. Then the scope. Recorded in generator params `drumOverrides` (section → override name;
   "as generated" removes the entry) and applied in orchestrate over the random decision. The Drums track of those
   sections is regenerated and spliced. Hand-set drum hits in those sections are replaced (the pattern changed).
2. **New fill** (Drums track, on a clip). Sizes: small, medium, big, or no fill. It replaces the fill that ends the
   section (patternEndOfSegment); the fills inside the section stay. Each pick draws a new fill from the song's fill
   palette, from its own stream. Recorded in the existing `sectionFills` param as `{ size, take }` (or null for no
   fill). Only those sections' fills are spliced; their drum pattern stays.
3. **Add <track> here** (any generated track, on an empty spot of its row). Then the scope. Recorded as a track edit
   `addClip { track, segments }` that makes the lane active there before the patterns are written, so it plays its own
   pattern (the one pattern of the track) with its sound. Spliced into those sections only.
4. **Mute clip / Unmute clip** on every track. On a section with sung or recorded takes it mutes the takes as today;
   on a generated track it sets `mutes[track] = true` in the section (a client-side edit, like Delete). The engine
   adapter treats a muted lane as silent; the clip stays visible, dimmed. Then the scope.
5. **Delete…** on every track: clip / all of its kind / the whole track.

## Not doing

Per-section sounds or patterns (against the constraint); "drums out" as a pattern (Mute clip covers it).

## Left to the builder

The dialog's look (reuse the existing DeleteTrackDialog style); where the items sit in the menu.
