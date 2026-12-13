# Mute or delete single vocal chops (design)

Owner 2026-12-13: "should we have a separate chop track where I can remove or mute individual chops?" — chose
option 1 (keep the list of chops, re-cut the audio when it changes).

## Why

A section's vocal chops are cut by the brain (`renderChops`, apps/brain/src/sing/dropChops.ts) into one audio clip on
the "Chops <section>" track. Today only the whole clip can be muted or deleted. The owner wants to drop single chops
that sound wrong and keep the rest.

## Approaches

1. **Keep the chop list, re-cut on change (chosen).** The song keeps each chop (when it plays, its word, on or off);
   the track draws them as blocks; muting or deleting one re-cuts the clip with the same code. Sounds exactly as now;
   a change takes a few seconds (no GPU).
2. Play each chop live in the browser engine: instant, but the gate, stutter, low-pass and ping-pong delay would have
   to be rebuilt in the engine and could sound different. Not now.

## Design

- **A chop's name.** Every chop the riff places gets a stable key from where it is: `<section>:<bar>:<onset>`
  (a blip: `…:blip`). The same options always place the same chops with the same keys (the riff's random draws do not
  change when a chop is left out).
- **Options.** `ChopOptions` gets `muted: string[]` and `removed: string[]` (chop keys; optional, absent = none).
  `renderChops` skips those chops. The level stays as it was: the clip is scaled by the peak of the full riff, so
  taking a chop out never makes the others louder.
- **What the page sees.** The chops response (and the stored track) carries the chop list:
  `{ key, startSec, lengthSec, word }` for each chop, removed ones left out. The Chops track draws a block per chop over
  the clip; a muted one greyed.
- **Editing.** Click a chop block: Mute / Unmute, Delete. Each re-cuts the clip (POST /api/uploads/section-chops with
  the new options) and replaces the track in one undoable edit, as Edit vocal chops… Apply does now. Edit vocal
  chops… keeps the muted and removed chops unless the riff itself changes (another riff, rhythm, notes or pitch:
  then the keys mean other chops, so they reset).
- Chops made before this have no list: their blocks appear after the next Edit vocal chops… Apply.

## Not now

Moving or re-pitching single chops; drop chops (the Dance drop's own chops) get the same later if wanted.
