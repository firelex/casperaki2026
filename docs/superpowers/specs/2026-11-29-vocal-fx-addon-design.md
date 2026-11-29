# Add vocal FX, add-on: more effects and a wetter chorus

Date: 2026-11-29. Status: approved by the owner in conversation ("No, do that. Fully implement autonomously").
It extends `2026-11-29-vocal-fx-design.md` (the base design), whose rules all still hold: patches made offline in the
Python vocals service, played as clips, ticked in the Vocal FX list, no fallbacks.

## Why

The owner's first live test found that the delay throw works and sounds good. It also produced these requests, in
the owner's words:

- "Did you notice" could become "did you n-n-notice": a stutter inside the line, with no gap needed.
- The "C-C-C-Casper" stutter at a chorus start.
- A band-stop sweep on one word, "on yet for example".
- An echo answering a line: "someone shouting an echo to a word when there's space … a deliberate echo (pasted in
  again)", or a one-syllable answer like "Yet". The shouted version from ACE is a later step.
- "Increased reverb in the chorus or at certain neuralgic points."

## The new effects

| Id | Name in the list | Mode | Where it goes | Sound |
|---|---|---|---|---|
| `wordStutter` | Stutter | replace | Any word of at least 2 syllables, or a one-syllable word lasting at least 1 beat, whose first note is at least 1/2 beat long. No gap needed. | The word's first 1/16-note slice played 2 or 3 times, then the whole word, time-compressed to end where it ended. "n-n-notice". |
| `stutter` (changed) | Lead-in stutter | **add** (was replace) | The first word of a line, with a silent beat before it in the take. **That beat may lie in the previous section**, which allows "C-C-C-Casper" at a chorus start. | 1/16 slices of the word's start, retriggered through the beat before the word. The word itself plays from the take, on time. |
| `bandStop` | Band stop | replace | One word, preferably the last word of a line (a hook ending, "yet"). | A narrow notch sweeping through the word's range, from about 300 Hz to 3 kHz and back, dry level matched. |
| `echo` | Echo | add | The gap after a line (at least 1 beat after the line's sung end, see the timing note below). Its words are the line's last 1 to 3 words: 1 by default, more when the gap allows it at the original speed. | Those words copied into the gap, sounding like a second voice: band-passed (about 400 Hz to 5 kHz), panned 30% off centre, 4 dB quieter, with a short bright reverb of their own. |
| `reverbThrow` | Reverb throw | add | The last word of a line with at least 1 beat after it, like a delay throw. | The word into a big, bright reverb (about 3 s decay), wet signal only, faded out before the next line. |

**Lead-in stutter changes from replace to add.** Its patch adds slices over a beat that is silent in the take, so it
no longer needs to clear the take (the base design's click and breath issues go away). Because it is an add patch, it
may start before its section, like a reverse swell, and the engine plays it over the previous section's tail. The
brain requires the take to be silent there: no sung note, including SoulX's phrase-end extension, in the beat before
the word.

**Timing note.** The fix round in progress makes every timing rule use the *sung* end of a phrase's last note (SoulX
holds it up to 1 beat past the written end). All the new effects use sung ends.

## Who suggests what

*Owner 2026-11-29: `wordStutter` and `hardTune` are no longer suggested (the in-word stutter "never makes any
impact"; hard tune degrades the voice and will be rebuilt). They stay valid effects, so the ones already in songs keep
parsing and playing, and an approved one is kept by later runs.*

- **Melody rules (brain):**
  - `wordStutter`: words that fit its shape, ranked by how early in a chorus line they are;
  - `stutter`: the first word of a section, most of all a chorus, when the beat before is silent;
  - `bandStop`: the last word of a chorus line;
  - `echo` and `reverbThrow`: line ends with a gap, as for the delay throw. One of the three per line end at most,
    the existing "one effect per line" rule.
- **DeepSeek:** the prompt gains the five effects with plain-English descriptions and the kinds of words that suit
  them:
  - an echo for a hook or a question worth answering;
  - a stutter for a word worth stressing, or a name;
  - a band stop for a word that hangs or drops away;
  - a reverb throw for a word that drifts or fades, like "away" or "gone".

  The prompt also says how many words the echo repeats. The answer schema gains `echoWords` (1–3) for echo cues.
- **Variety** (from the fix round): at most 3 of the 10 suggestions and 2 of the 6 ticked per effect. A delay throw,
  an echo and a reverb throw count separately.

## The wetter chorus (a mix setting, not a patch)

**Turned off by the owner 2026-11-29: no genre lifts any section; every sung take plays on the plain wet lane (the lift machinery stays, unused).**

Choruses get more reverb and delay on the lead vocal than verses, as a per-genre setting.

- **The setting** lives in the genre data (`packages/song-schema/src/genres.ts`, the genre recipes and base genres):
  `vocalSendLiftDb: { reverb, delay }` per section type. The section types are verse, preChorus, chorus, postChorus,
  bridge, intro and outro, as the brain names them. Missing types get 0.
- **Defaults (my call, to be tuned by ear):**
  - Casperaki Pop and Bright Pop: chorus reverb +4 dB and delay +3 dB, preChorus reverb +2 dB, verse 0;
  - every other genre: chorus reverb +3 dB and delay +2 dB.
- **How it plays:** the lead's SoulX takes already play on the lane `Vocal wet` with fixed sends (reverb −14 dB,
  delay −24 dB). Lifted sections need those sends raised for that section's clips only.
  - Use the engine's existing per-section automation if it can carry send levels.
  - Otherwise, put lifted sections' clips on a second wet lane of the same track with the lifted sends. That lane
    must behave as the same track everywhere: one mixer strip, one mute and solo (`apps/web/src/audio/vocalLanes.ts`
    `trackOfLane`, `mixerStrips`, `laneGains`), the stem export and Pro mode.
  - The builder chooses, and must not change the engine's C++ unless no adapter-only way exists. If a C++ change is
    needed, it must be made to the shared WASM and native engine source.
  - Vocal-FX patches follow their take onto whichever lane it plays on.
- **Scope:** the lead vocal and its backings, which share the lane rules. Not rap or AI layers.
- **Not in this add-on:** a control in the UI. Pro mode's existing per-lane send edits still apply on top.

## Non-goals

- The shouted answer from ACE ("Yes!") as a new word. That is the next step, not this add-on.
- Changing the effects already built, beyond the stutter's mode and what the fix round changes.

## Tests (the base design's standards)

- **Python:** each new effect on synthetic tones (length, level within 1 dB, no clicks through the engine
  crossfade, and the sound's defining property), plus one run per new effect through the `fx` stage. For example:
  - `wordStutter` keeps the word's end time within 5 ms;
  - `echo` lands in the gap and is panned off centre;
  - `bandStop`'s notch moves.
- **Brain:** a rule test per new effect, firing and not firing. The lead-in stutter fires on a chorus's first word
  when the previous section's sung end leaves a silent beat, and doesn't when it doesn't. Also: the cue schema with
  `echoWords`, the variety caps, and the sends per section type in the lowered engine instruments.
- **Engine adapter:** sends differ per section type as set, mute and solo still act on the whole track, and a patch
  plays on its take's lane.
- **Live check:** run on the owner's Casperaki Pop song (`55b55a42a533db91`) after deploy, then report what was
  placed.
