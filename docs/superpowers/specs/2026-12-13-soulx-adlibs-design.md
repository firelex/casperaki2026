# Ad-libs sung by SoulX (design, 2026-12-13)

## Why

The owner (2026-12-13) wants ad-libs to work like the vocal chops: chosen in a dialog, kept with the song, reopened with
"Edit ad-libs…", repeatable by a take number. Asked which parts, the owner added: SoulX sings them (not ACE-Step), they
are sung alongside the main voice, panned more widely, the dialog offers a few ad-lib lines written by DeepSeek, and the
ad-libs get a singer of their own.

## Goals

- "Add ad-libs…" opens a dialog with these fields:
  - ad-lib lines DeepSeek suggests for this song (editable, one per line);
  - the choruses they go into (the final ones ticked first);
  - the singer (any singer, by default not the lead's);
  - a take number.
- The app writes an **"Ad-libs" note track**: short phrases with words, on notes, like a vocal lane. They generally
  overlap the singing, and the gaps are used too (owner 2026-12-13: "Ad-libs should generally overlap with the singing
  voice, not just sing in the breaks. The melody needs to work with the main melody of course."). The owner chose
  option 1 (a note track) on 2026-12-13.
- SoulX sings that track with the chosen singer. The result plays on its own "Ad-libs" lane next to the lead, each
  phrase panned far left or far right in turn.
- The settings are stored on the song. "Edit ad-libs…" reopens them, and Apply makes the ad-libs again. The same take
  number gives the same notes, and as near as SoulX allows the same singing.
- The ad-lib notes open in the piano roll like any vocal lane. Edited notes or words make the ad-libs out of date, and
  "Sing ad-libs again" re-sings them.

## Non-goals

- No change to Sing for the lead and backings. Sing leaves the ad-libs alone, and the ad-libs leave the lead alone.
- No mixer pan control. There is no pan anywhere in the mix. The pan is baked into the take, as the backings' is today.
- ACE ad-libs made before stay playable, but the menu no longer makes new ones.

## Approaches (owner picked 1)

1. **A note track sung by SoulX.** Editable in the piano roll, can be sung again. It needs a phrase writer and a new
   SoulX singing step.
2. **Audio only.** SoulX sings each line straight onto an audio track. Quicker, but the only way to change it is to
   make it again.

## The design

- **Lines (DeepSeek):** `POST /api/adlibs/suggest {song}` answers with 4-6 short ad-lib lines. The prompt carries the
  song's chorus lyrics and asks for 1-4 words each, in the song's spirit ("oh yeah", "call the shots!"). It is a
  synchronous route, like the avatar backstory one: one model call, JSON answer, one correction round.
- **Phrases:** a pure arrangement edit `writeAdlibs(song, {lines, sections, seed})` with these rules:
  - Per chosen chorus, it places the lines in turn, mostly over the lead's held notes (a lead note of a beat or more)
    and in its rests, so the ad-libs answer and colour the singing rather than covering its words. A phrase of 1-4
    words gets a short rhythm (8ths and quarters).
  - Its pitches fit the main melody. Every ad-lib note is a note of the chord under it, and against the lead note
    sounding with it forms a third, a sixth, a fifth or an octave: never a second, a seventh, a tritone or a unison.
    The phrase keeps to one side of the lead, mostly above it (a harmony line), within the singer's range. Over a lead
    rest it moves by step from its last note.
  - Words get phonemes as the lyric writer does.
  - It adds an "Ad-libs" vocal lane (Vocal group) and records the settings in the generator params
    (`adlibs: {lines, sections, singerId, seed}`).
  - Everything is drawn from the song's seed plus the take number.
- **Singing:** a background task "Sing ad-libs" sends the svc-vocals `sing` stage a new `extras` list:
  `[{track:'Ad-libs', segment, notes, pans}]`, with the chosen singer's voice.
  - `sing.py` sings each extra with `Singer.sing` (the lead's path, with the word checks).
  - It pans each phrase ±0.8 in turn and writes takes for track "Ad-libs".
  - For ad-libs only, the take number seeds torch before inference.
  - The vocal chain and levels are those of the backings, -9 dB under the lead.
- **Storing:** the takes are stored as `soulx-vocal` attached to "Ad-libs". `storeTakes` accepts the planned extras.
  `applySungVocals` replaces only the takes of the tracks a run sang, so re-singing the lead keeps the ad-libs and
  the other way round.
- **Playing:** this needs no engine change. A take on "Ad-libs" gets its own "Ad-libs wet" lane and mixer strip.
- **Edit:** "Edit ad-libs…" sits in the vocal column of the menu when the song has ad-libs, with "Remove ad-libs"
  next to it. The assistant's `add_adlibs` tool moves to the new task.

## Left to the builder

- The exact phrase rhythms and the overlap share.
- The suggestion prompt's wording.
- Where in `sing.py` the extras run.
- The tests, through the targeted spec files.

svc-vocals must be restarted while idle after the Python change.
