# Playing the lead melody into the Studio with a MIDI keyboard — design

Date: 2026-12-11. Status: for the owner's approval.

## Intent

The owner has a USB MIDI keyboard. Today Casperaki listens to it only in the Piano School
(`apps/web/src/schools/piano/midi.ts`, Web MIDI: Chrome and Edge, not Safari or iPad). The owner wants to play the
**lead vocal's melody** straight into the Studio's **detail view** (the window that opens on one track in one section,
with its piano roll and its score), both **live** (playing along in time) and **step by step** (one note at a time at
a cursor), then let Casperaki **detect chords** that fit the new melody. Today that view cannot change notes at all:
its piano roll and score only show what the generator, Hum or Transcribe wrote (only lyric words and vocal effects can
be edited there).

Success: open the lead vocal's detail view, set a cursor, play a melody in (live or step by step), hear it, undo it,
have it saved with the song like any other edit, optionally re-fit the section's chords to it, and press Sing to hear
it sung.

## Goals

1. **Only the lead vocal is editable** (owner, 2026-12-11). Every other track's detail view stays as it is.
2. **A cursor** in the detail view's piano roll and score.
   - A click that does not drag puts the cursor at that spot, snapped to the view's grid (1/8, 1/16, 1/32); Alt turns
     snapping off, as it does for selections today. (Today such a click only clears the selection.)
   - Dragging still makes a selection (unchanged). A selection replaces the cursor; a click replaces the selection.
   - In the score, a click in a bar puts the cursor at that beat, drawn as a vertical line through the staff.
   - Left/Right arrow keys move the cursor by one grid step.
   - Play starts from the cursor; with a selection it still loops the selection.
3. **Step entry.** With the keyboard connected and no playback running, pressing a key puts a note at the cursor, one
   grid step long, then moves the cursor on by one grid step. The lead is one voice: a note already at the cursor is
   replaced, and pressing several keys together keeps the highest. Backspace removes the note of the step before the
   cursor and moves the cursor back onto it. Each step is one undoable edit.
4. **Live recording.** A **Record** button next to Play.
   - One count-in bar with the click, then playback runs from the cursor (or loops the selection) and what is played is
     captured with its timing.
   - Note starts snap to the view's grid; lengths are kept as played, rounded to the grid (at least one grid step).
     Overlapping notes (the next key pressed before the last was let go) are cut so the line stays one voice.
   - Stop (or Space) ends the take. **The take replaces** the lead's notes in the stretch recorded: from the cursor to
     where recording stopped, or the selection. With a looped selection, the last full pass is kept.
   - An **Overdub** switch keeps the old notes outside the new ones instead of clearing the stretch (new notes still
     replace old ones they overlap, the line stays one voice).
   - The practice tempo already in the view slows playback down for hard passages; timing is stored in beats, so it
     plays back at the song's tempo.
   - A whole take is one undoable edit.
5. **Solo.** A **Solo** button next to Play and Record. On: only the lead (and the click) is heard. Off: the rest of
   the song plays as backing, the way the Studio normally plays it (uploaded tracks included). It applies to Play,
   Record and step-entry previews and is remembered between visits.
6. **Hearing the keys.** Every key pressed sounds at once in the browser (a keyboard may have no speakers). The lead is
   already previewed "on a piano" in this view (the engine does not sing), so keys sound on the same piano, using the
   Piano School's `PianoVoice` sampler (`schools/piano/pianoVoice.ts`).
7. **Scale notes only.** A switch: when on, any key outside the song's key (major or minor scale of the section's key)
   is moved to the nearest scale note before it is heard and stored. Off by default.
8. **Which sections change.** When more than one section of the same kind has an identical lead melody (for example
   every chorus), an edit changes **all of them by default**, with a switch to change only this section (owner). The
   sections whose lead differs (e.g. a changed last chorus) are left alone and named in the view, so an edit never
   wipes out a difference the user did not see.
9. **Lyrics are refitted only when the user asks** (owner, 2026-12-11, replacing "syllables follow in order"). Playing
   notes in leaves the section's lyrics as they are and puts no words on the played notes (none are shown). A
   **Refit lyrics** button in the lead's detail view puts the section's lyrics onto the played notes, syllable by
   syllable in order (spare notes get none, extra syllables are dropped, and the view says so), in every matching
   played section. Words typed note by note on played notes change those notes only. Sing on a played section whose
   notes have no words refuses with "Press Refit lyrics first".
10. **Old sung takes go silent.** A section whose lead was edited no longer plays its sung takes (owner: the old voice
    must not play over the new tune) until Sing is run again; the view says the section needs Sing.
11. **Detect chords.** A button in the lead's detail view: Casperaki fits chords to the section's melody (as written
    now), shows them in the chord lane as a proposal, and Apply makes them the section's chords (one undoable edit,
    same sections switch as goal 8); Cancel drops them. The backing then follows the new chords (see Constraints).
12. **Saved like any edit.** Melody edits are a brain track edit (`setLeadMelody`) stored as a new generator param
    `playedMelody` (section → notes, like `sungMelody`), so the backing vocals follow, regenerating keeps it, and undo,
    redo and autosave work as for every other edit. (Changed from a local `song-edit` command while planning: the lead
    is regenerated from the generator params, so a local edit would be lost and the backings would not follow.)

## Non-goals (first version)

- Every track other than the lead vocal (owner).
- Editing notes with the mouse (drawing, dragging, resizing notes). Only the cursor is added for the mouse.
- Velocity: the lead's notes carry none (the singer decides loudness).
- Pitch bend, mod wheel, sustain pedal and other controller messages.
- Recording across several sections in one take: a take stays within the section the view shows.
- Safari and iPad (no Web MIDI).

## Anti-goals

- A take that lands off the beat because of audio or MIDI delay: recorded notes must line up with what was heard.
- A silent failure: if the keyboard is missing, the browser refuses MIDI, or an edit cannot be applied, the view says
  so plainly (no quiet fallbacks; the owner's global rule).
- Losing work: a take, step or chord change must always be undoable, and no edit may be lost to a concurrent save.
- Old sung audio playing against a new melody.

## Constraints and how things work today

- **Detail view**: `apps/web/src/editor/sequencer/ClipDetail.tsx` (piano roll `PianoRoll`, score `Score.tsx`,
  selection via `beginRangeDrag` in `rangeDrag.ts`, grid, practice tempo, metronome `metronome.ts`, lyric editing
  `lyricEdit.ts`, the lead's "As written / As sung" views). Opened from `apps/web/src/editor/TimelineView.tsx`.
- **What the detail view plays**: `patternSong` in `preview.ts` cuts the song down to this track in this section, which
  the live player (`apps/web/src/audio/livePlayer.ts`, WASM engine in an AudioWorklet) plays; the lead is played on a
  piano. The live player has per-lane mute and solo and a loop range; Solo off means playing that section of the whole
  song with those controls.
- **The live player cannot sound single notes as they come**: hence `PianoVoice` for the keys (goal 6).
- **Where the lead's notes live**: `vocalNote` events in `arrangement[section].overrides[lead].bars[].notes`
  (`packages/song-schema/src/schemas/notes.ts`), with syllables. Sections sung before "keep the written melody" keep
  their lead in `params.sungMelody` (a transcription of what was sung); newer ones keep the written notes in the
  overrides plus a `sungAs` record (`packages/song-schema/src/sung-melody.ts`). An edit must leave the section with one
  written melody (the edited one) and no stale sung record; see memories "sungMelody freezes phonemes" and "Stressed
  syllable gets the length". The take staleness/muting machinery is in `packages/song-schema/src/vocal-takes.ts` and the
  `setTakesMuted` edit.
- **Chords from a melody already exist**: `packages/arrangement/src/hum/chord-fit.ts` (Viterbi fit of chords to a
  melody, 8-bar windows, two chord slots a bar, major key) and the brain's `refitChords` (`apps/brain/src/hum/fit.ts`),
  used by Hum. Detect chords reuses them; minor-key and non-8-bar sections need checking.
- **No edit changes a section's chords today.** Most backing tracks store chord-relative instructions (chords,
  arpeggios, strums: the engine plays them on the section's chords) and follow new chords by themselves; tracks stored
  as fixed notes (e.g. some bass and melodic parts) would clash and must be rewritten for the new chords by the brain,
  keeping their sound and pattern. Detect chords therefore needs a brain-side edit (like the existing `TrackEdit`s in
  `apps/web/src/api/tracks.ts`), not only a local one.
- **MIDI input**: reuse `watchMidi` / `parseMidi` from `schools/piano/midi.ts` (moved to a shared place, not copied).
- Downstream packages import the built `packages/*/dist`; rebuild after changes.
- Deploy only through `deploy.sh`; never run a local web build in the shared tree.

## Approaches

1. **Live recording only**: closest to playing an instrument; weak for fast or tricky passages.
2. **Step entry only**: precise and needs no timing skill, but feels like typing.
3. **Both, with a cursor** — **chosen by the owner** (2026-12-11): record live, then fix or add notes step by step.
   Both need a cursor, which the view does not have yet, so the cursor is part of the work.

Owner's decisions (2026-12-11): only the lead vocal; Solo button chooses whether the backing plays; edits change every
matching section by default with a switch for this section only; old sung takes do not play after an edit; Detect
chords and Scale notes only buttons.

Calls made in writing this up (owner to check): a take replaces the recorded stretch, Overdub keeps the rest; "all
choruses" means only those with an identical lead; scale lock off by default; no velocity; chords are proposed and
applied with Apply; Solo off includes uploaded tracks.

## Left to the builder

- Where the shared MIDI module lives, and how MIDI event times are matched to the live player's clock (including the
  audio output delay) so takes line up.
- The shape of the new song edit(s) (e.g. one `setLeadNotes` replacing a beat range in given sections, with an overdub
  mode and step entry), and the brain edit for chords.
- Building the backing-playback song and muting the recorded stretch.
- Layout of the new buttons and switches and the score cursor's drawing.
- Tests: the song edit (replace, overdub, step, sections scope, syllables, takes silenced), snapping and take trimming
  as pure functions, scale lock, chord fit on a section, and the cursor and keys in component tests.
- Suggested order: cursor → step entry → live recording → Solo → scale lock → Detect chords, each shippable.
