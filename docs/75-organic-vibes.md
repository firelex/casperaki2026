# 75 — Organic Vibes: its own picker, a fitted bass, a piano that rings, moving pads

Owner, 2026-12-02: "fix organic vibes in the same way as we fixed bright pop" (docs/73). Then, on the first renders
("significantly worse ... they sound empty"): check how the earlier players handled the piano ("the tonejs version. OR
the previous juce version"), the humanizer, "if we have a finger picked guitar, we always need a bit more - like a pad",
and "add any FX on the pads - to make them gently pulsate in line with the beat or to have some stereo flanging effect
in line with the beat - like the pads in Cher's Believe". Fresh songs only (`baseRecipe`); songs made before keep the
legacy rules.

## Measured on 40 legacy songs

The bass met the kick badly in 18% of sections; 30 songs had two keyboards and 16 two guitars at once (the legacy
per-section activation added them); the verse was as full as the chorus (3.1 against 3.2 melodic parts).

## The recipe (`BASE_GENRE_RECIPES.organicVibes`)

- Bright Pop's picker by role (`partsPlan: 'pop'`, selection/pop-parts.ts) with an acoustic roster
  (`rollOrganicRoster`): a soft pad (bright in 1 of 4), an acoustic guitar and/or a piano (acoustic; electric guitar
  and electric piano in 1 of 4 each), strings in 30%, brass in 20% (a chorus colour, new to the picker; drawn only when
  a song has brass, so Bright Pop is unchanged), no plucks or leads. 40 songs: no two of a kind, verse 1.2 and chorus
  2.6 melodic parts.
- The bass fitted to the kick (`bassFit: 'pop'`, relaxed lines: held, kick-locked, offbeat): 0% off. The bass only
  electric, upright or a soft synth (`bassSounds`; the library has no Organic Vibes basses, and the fallback drew 808s,
  wobbles and distorted basses).
- `padUnderGuitar`: wherever the guitar plays, the pad plays too (no draw, so nothing else in the song moves).
- `mix`: the synths bus (the pads) pumps gently on every beat (its SimpleSide: mix 0.3, one-beat cycle) and a new
  tempo-synced stereo flanger sweeps once a bar (`inserts`: BeatFlanger, mix 0.45, 4 beats, 3.3 ms, feedback 0.5,
  right channel a quarter cycle behind). `inserts` (song-schema mix-overrides) appends plugins to a bus's chain, so
  existing slot numbers stay.

## The engine (apps/web/wasm/engine; every genre)

- **Piano release** (`Sampler::setReleaseFrames`, Mixer: keysAcousticPiano and keysElectronicPiano): after its
  note-off a piano note fades out linearly over 2 s, as the pre-2023 JUCE CasperakiSamplerPlugin's ADSR release did.
  Since 2026-11-22 every tonal note had stopped dead at its written length (the +2-beat tail was removed then, because
  sustaining sounds rang at full level under the next notes; a release fades instead). Organic intro gaps (near-silent
  10 ms frames) went from 19% to 0%.
- **Humanized timing** (Resolver `emitSynthsClip`, own random stream `timingRng_`): each synth/keys note starts up to
  10 ms early or late, as the Tone.js player's "humanize" (casperaki2-engine-js views/js/modules/common/tools.js);
  velocities still follow the written position (legacyTonalVelocity). The REAPER renderer did the same (±1/128 note,
  HelperClass.js). Guitars keep their recorded feel; the bass stays on the kick (as in Tone.js).
- **BeatFlanger** (airwindows/BeatFlanger.cpp): stereo flanger, sweep locked to the song time; mix 0 is a bit-exact
  passthrough.

The Tone.js player gave the piano only a 0.1 s release and no effects; its guitars were doubled by a second sampler
through a ping-pong delay and reverb.
