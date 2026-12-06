# Loudness check (piece 2 of 5: the Studio assistant does all song work)

Owner, 2026-12-06: approved approach A ("Okay, fine. A").

## Intent
Before the assistant (or the user) says a change did something, measure it. A change that makes no audible difference
(the vocal reverb lane override earlier today) must show as exactly that.

## Approaches
- **A (chosen): a server render** as export makes it: the song with the editor's current Pro mix, mastered towards
  the song's reference; loudness per section of the whole mix, and of chosen groups rendered alone.
- B: the page's live measurement (get_levels). Rejected: before mastering, without what the sends add, stale after
  an edit.

## Design
- Brain `render/loudnessCheck.ts`: `checkLoudness({ song, mixOverrides, groups })`:
  - one render of the whole song (RenderService.renderMix, the shared queue), mastered with casperaki_master and the
    song's reference (masteringReferenceOf); one render per group alone (CASPERAKI_SOLO = the group bus, at most 3);
  - per section (from the song's structure and tempo): integrated loudness (LUFS) and true peak of the mastered mix,
    the unmastered mix's loudness, and each group's loudness (unmastered: mastering works on the whole mix);
  - "compared with the last check": the last check per project (owner + the project's created time, kept in memory),
    with the difference per section and group, and `identical: true` when the unmastered audio is bit-identical.
- Groups are the mix's group buses: acousticGuitars, bass, drums, electricGuitars, fx, keys, kicks, leadSynths,
  orchestral, percussion, synths, vocals.
- `POST /api/songs/:id/loudness-check { song, mixOverrides?, groups? }` → the check (about 20 s per render).
- Assistant tool `check_loudness { sections?, groups? }`: the same function on the reply's song and the mix the page
  sent with the message (the chat body gains `mixOverrides`). Prompt rule: check before claiming a level difference
  and whenever the user asks whether a change worked; a mix change made in this reply is heard in the next message's
  check (the page applies it).
- Editor: a **Check loudness** button in the Pro bar opens a window with the table (sections × mix, peak, groups) and
  the differences from the last check; "No audible difference" when identical.

## Non-goals
Judging the sound; stems of every track; checking a mix change within the reply that made it.

## Tests
Brain: section windows from structure and tempo; the table from a rendered tone file; identical detection; the
route refuses a song the user does not own; the tool returns the table and compares with the last check (render
faked). Web: the window renders a check and its differences.
