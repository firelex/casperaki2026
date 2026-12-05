# Slower singing, full phrase releases, and Tightening and Dry buttons

Date: 2026-12-05. Branch `feat/vocal-render` (from feat/full-flow 6d049d7).

## Why

The owner listens to SoulX takes and hears two problems:
- quick notes (sixteenths) are smeared;
- phrase endings are cut off.

The owner also wants to judge the bare singing, without the production around it. Two listening tests on 2026-12-05
settled the approach (files in `~/casperaki-data/melody-listening/slow-sing-test/`, verse 1 of "Neon Promises",
Bright Pop at 118 bpm):

- **Speed.** The verse was sung at 100%, 85% and 75% speed, then stretched back to tempo with pitch kept. The owner
  picked 85%. At 118 bpm that is about 100 bpm.
- **Cut-offs.** The test measured what SoulX does after a phrase's last note: it sings each note exactly as long as
  the score says, at nearly full level, and never releases on its own.
  - With 0.3 s of room after the phrase (today's `RELEASE_SEC`), the audio stops mid-sound, 15 to 32 dB under the
    phrase's peak.
  - With 3 s of room, it was still holding the vowel at the end.
  - A version with a 250 ms smooth fade from the written end of the last note was approved by the owner: "release
    sounds right".
- **Last notes.** The owner asked whether the last notes are too long. They are not (2 beats in the test verse); the
  problem is the missing release, so last notes are not shortened.

## Goals

1. **Slower singing.** SoulX sings every lead section at `SING_BPM` = 100 bpm, or at the song's own tempo when that
   is slower. Signalsmith Stretch (pitch kept) then brings the take back to the song's tempo. Songs at 100 bpm or
   slower are sung as today.
2. **Full phrase releases.** Every phrase's last note sounds for its full written length, then fades out smoothly
   (raised cosine) over `RELEASE_FADE_S` = 0.25 s, measured in the final take at song tempo. Nothing is chopped.
   - **No collisions** (owner, 2026-12-05: stretching beats fading, which could lose a final "s").
     - When the next phrase starts before the release would end, the last note's audio (word and final consonant
       whole) is time-compressed with pitch kept, so the note plus its release end at the next phrase's start.
     - The note is compressed to no less than 60% of its length (`MIN_LAST_NOTE_FACTOR` = 0.6, tightening's limit).
       Past that, the release overlaps the next phrase by the remainder.
   - A final S or Z is already its own short note inside the written length (`soulx.phrases`), so the fade never
     touches it.
3. **Tightening button** (owner: "two buttons - one for tightening and one for dry"). It switches the lead between
   the take put on the beat and the take as sung.
4. **Dry button.** It plays the vocals with no effects at all:
   - no vocal chain (EQ, compressor, exciter, limiter): the take from before the chain, matched in loudness to the
     processed take so the switch compares sound, not level;
   - no vocal FX moments (hard tune, echo, stutter and the rest);
   - no reverb or delay sends;
   - the vocals group bus plugins bypassed (ConsoleSubIn, DeEss, EQ, Logical4, Air2, ConsoleSubOut).

## Non-goals

- Re-singing existing songs. Takes already sung play as before. The two buttons are greyed out on takes that lack
  the extra versions, with a tooltip saying "Sing again to use this".
- Shortening or stretching last notes.
- Changing the stored song tempo or anything the brain fingerprints (`checkUnchanged` compares bpm). The slow-down
  lives inside the vocals service only.
- Rubber Band. Signalsmith Stretch (MIT) is already a service dependency (`python-stretch`) and does the same job;
  Rubber Band is GPL unless licensed.

## Anti-goals

- Saved songs must not change sound when this ships.
- The stretch must not move phrases off the beat. A phrase that starts at beat b at 100 bpm must start at beat b at
  the song's tempo after the stretch, within 10 ms.

## Approaches considered

- **Stretch the whole section take back** (chosen). Sing the section at `SING_BPM`, then stretch the whole take by
  one factor, `SING_BPM / bpm`. Phrase placement scales exactly, it is one stretch call per section, and tightening
  (produced genres) then runs on the stretched take as today.
- **Stretch each phrase separately.** This gives the same result with more seams and more code. Rejected.
- **Shorten long last notes with a stretch everywhere** (the owner's first idea). It moves the chop earlier rather
  than removing it, since SoulX never releases on its own. Rejected as the general fix. It is kept for the one case
  where it helps: a release that would collide with the next phrase (Goal 2).

## Design

### Vocals service (`apps/models/services/vocals`)

**`pipeline/soulx.py`**
- `Singer.sing(notes, bpm, bars, section, rest_after)` keeps its signature and returns the take at the song's tempo.
- Inside, it sings at `sung_bpm = min(bpm, SING_BPM)`, with the phrase layout from `phrases(notes, sung_bpm, ...)`.
- Each phrase is rendered with `RELEASE_ROOM_S` (0.6 s at sung tempo, replacing `RELEASE_SEC`) of `<SP>` after it.
  It is then cut at the written end plus the fade, faded with a raised cosine, and added at its start.
  - The fade at sung tempo is `RELEASE_FADE_S * bpm / sung_bpm`, so it is 0.25 s after the stretch back.
  - Collision: if the next phrase starts less than one fade after the written end, the last note's span (from its
    start to its written end) is compressed by the factor that makes note plus fade end at the next phrase's start.
    The factor is never below 0.6. This uses the same `python_stretch` approach, with the phrase render kept up to
    the note's start and the compressed note spliced on.
- When `sung_bpm < bpm`, the summed section is stretched to `bars * 4 * 60 / bpm + TAIL_S` seconds with one
  `python_stretch` call.
  - Reuse the approach in `pipeline/fx.py` `_stretch`: one `process()` call, context padding.
  - Raise if the output is short.

**`pipeline/sing.py`**
- For each lead section, the service writes and lists four versions of the take: tight or loose (put on the beat or
  as sung), each with or without the vocal chain.
- `tight` exists only when `tighten` is true (the produced genres). Without tightening, only `loose` and `loose_dry`
  exist, and the Tightening button is hidden.
- Dry versions skip `chain.process`. They are matched to their processed sibling's loudness with
  `levels.match(dry, processed, 0)`, so the levels and lane gains stay right for both.
- Every version goes through the same `_stereo`, `levels.fit` and 44.1 kHz float WAV path.
- `sing.json` takes gain `variants: {"dry": file, "loose": file, "looseDry": file}`. `file` stays the default
  version: tight and processed, or loose and processed in other genres.
- Backing takes: see the open question below.

### Brain

- `storeTakes` stores every variant file like the main one (`<sha256>.ogg`).
- The take artifact records `variants: { dry?, loose?, looseDry? }` (stored refs). This needs a song-schema change
  with zod, optional, so old artifacts stay valid.
- `levelVocals` applies the same gain to every variant.

### Song state and playback

**Tightening**
- A song-level setting: `vocals.tightening: boolean`, default on, absent = on.
- It is saved, so it also decides exports and full renders: an owner who prefers the loose take keeps it.
- Off: the engine-adapter picks the `loose` (or `looseDry`) file for every lead take that has it.

**Dry**
- A listening switch in the player, not saved, never in exports.
- On:
  - the engine-adapter picks `dry` or `looseDry` for the lead takes;
  - it emits no vocal FX clips (the plain take plays where the patches were);
  - the player sets the vocal lanes' reverb and delay sends to off and bypasses the vocals group bus plugins.
- The bus bypass needs a new WASM export, `mixer_set_bus_bypass(bus, on)`, in `apps/web/wasm/engine`
  (`main_render_wasm.cpp`, `Mixer.h`), and a worklet message.
- The sends use the existing `mixer_set_lane_send`.

**Buttons**
- Both sit on the Vocal strip in the mixer (`Mixer.tsx`), next to Mute and Solo.
- Both are greyed out with the tooltip when no lead take has the needed variant.
- Switching re-builds the playback clips the way a mute change does today; no re-render on the server.

## Testing

**Service (pytest, CPU where possible)**
- **Phrase placement:** with a stub model that returns a click at each phrase start, the stretched take has each
  click within 10 ms of its beat at song tempo.
- **Collision:** a phrase whose next phrase starts 100 ms after its written end has its last note compressed, so
  the fade ends at the next phrase's start (±10 ms). A gap that would need a factor below 0.6 stops at 0.6.
- **Release:** the last 5 ms of each phrase render are below -60 dB relative to the phrase peak, and the fade length
  is 0.25 s ± 10 ms at song tempo.
- **Sung tempo:** a 90 bpm song is not stretched (`sung_bpm == bpm`).
- **Dry versions:** the dry take's loudness is within 0.5 LU of its processed sibling.
- **Files:** `sing.json` lists the variants and every file exists.

**Brain and schema (vitest)**
- Variants are stored.
- Old artifacts without variants still parse.
- `levelVocals` applies the gain to every variant.

**Adapter and web (vitest)**
- The clip file chosen for each combination of tightening and dry.
- No FX clips when dry.
- Old takes give greyed buttons.

**WASM**
- A bus bypass test in the engine's test harness: with the bypass on, the bus output equals its input.

**Listening**
- Re-make three songs and hear the buttons: the Bright Pop "Neon Promises" verse, a Dance song near 128 bpm, and a
  fast song (150+ bpm) to hear the biggest stretch.
- The owner judges before merge.

## Open question for the owner

**Backing vocals when Tightening is off.** Backings are the lead re-pitched by SoulX-SVC from the tightened take.

- (a) Also make loose backings from the loose take. The backings follow the loose lead exactly, but the harmony step
  takes about twice as long in Sing.
- (b) Keep the backings tight. Sing is no slower, but with Tightening off the lead and its backings drift apart by
  up to the tightening moves (tens of ms).

Builder's recommendation: (a), because a doubled lead that drifts is the kind of flaw the button is meant to let
the owner judge cleanly.

## Left to the builder

- Exact UI copy beyond the button labels "Tightening" and "Dry" and the tooltip above.
- How the player re-builds clips on a switch, matching the mute path.
- File naming inside the job folder.
