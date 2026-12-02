# 69 — Casperaki Pop drums, measured from two reference songs

Owner, 2026-12-02: "analyze two songs and see if we can come up with an algorithm that generates similar drum
patterns ... bass drum and trap hi-hat patterns", then "Build this as the drum pattern algorithm for casperaki pop",
"Trap verses, pop elsewhere is good - but we can also randomize it a bit", the finer drum grid in both engines now, and
multi-bar drum patterns for every genre.

## The two references

| | Song A: Kim Petras, "Need For Speed" | Song B: TAEYANG, "Would You" |
|---|---|---|
| Tempo | 121 bpm | 140 bpm (trap half time; Beat This! reports 70) |
| Kick | 1, 2&, 3&; the 1 left out every other bar | a lone 1 (an 808 that rings on); a 3 in bar 2 in 38% of cycles |
| Snare/clap | 2 and 4; ghost snare on 3a (67%) and on 1& in the second bar (48%) | 3, then 4 in the second bar (100%) |
| Hats | straight 8ths, a 16th on 3a (76%); the sample has a built-in flam (two transients ~20 ms apart, same level) | 3+3+2 sixteenth cell: 1, 1a, 2&, then 3&; bar 1 adds 4 with a 32nd double and 4&, bar 2 adds 3a and 4& |
| Rolls | straight 32nds from 4& into the downbeat, full level, at the end of every 4-bar phrase | every second bar after 4&, ~5 dB under the main hats: 32nd triplets, a gap, then 64ths (identical in bars 11, 15, 19, 23, 27) |

### How it was measured

1. Audio from YouTube (yt-dlp), drums separated with Demucs htdemucs_ft (weights in
   `/mnt/d/casperaki-models/facebook__demucs-htdemucs_ft`; the in-tree `apps/models/services/demucs` run with the vocals
   venv plus `julius dora-search openunmix lameenc treetable retrying submitit`, and
   `TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1` for Meta's checkpoints).
2. Beats and downbeats with Beat This! (`apps/brain/python/beat_track.py`, hum venv). A straight line fitted through the
   downbeats gives the bar grid (median error 6 ms). Beat This! reports times in 20 ms frames, so the grid's phase was
   then set from the hits themselves (circular mean on the 16th grid over +-4 bars); without that every hit read one
   1/24 beat early.
3. Hits from the drum stem by band: kick below 120 Hz, snare/clap 1-5 kHz, hats above 8 kHz (onset = a rise in band
   level). Each hit placed on a 24-steps-a-beat grid (median distance 3-5 ms), the groove bars folded into a 2- or
   4-bar cycle and counted per slot. Raw intervals inside the rolls gave their rates (1/8, 1/12, 1/16 beat).

## The generators

`packages/arrangement/src/patterns/drums-authored.ts`, styles in `data/patterns/drums/bank-index.json`:

- `casperaki-pop-verse` (`casperakiPopVerse`): the trap flavour 75% of the time, else the pop flavour.
- `casperaki-pop-section` (`casperakiPopSection`): the pop flavour.

Both write a 4-bar cycle on kick (`bassDrum1`), snare (`snareDrum1`), clap and closed hat (`hiHatClosed1`). The random
choices: the pop kick's two off-beats (mostly 2& and 3&), whether the 1 drops in alternate bars (70%), the ghost notes
and hat 16ths at their measured rates, the phrase roll (half or whole beat of 32nds), a short roll in bar 2 (30%); the
trap second snare on 4 (80%), a kick on 3 in bar 2 (50%), an 808 pickup (30%), and each of the two rolls from five
shapes (the measured triplet-to-64th roll twice as likely).

The recipe (`packages/song-schema/src/genres.ts`): verses take the verse style; pre-chorus, chorus and bridge the
section style; intros, outros and breaks keep Bright Pop's drums. The recipe's verse hip-hop hats and half-time verses
(2026-11-28) are gone: the trap flavour is half time already and writes its own hats. Velocity stays the engine's
position rule (below), which already plays the off-beat roll hits about 10 dB under the beats.

Not modelled: Song A's flammed hat is a property of its sample, not of the pattern.

## The fine drum grid and multi-bar patterns

- Engine adapter (`packages/engine-adapter`): a section's drum override now carries every bar of the section (before, only
  the first bar with a hit reached the engine, in every genre, so bar 2 of every 2-bar pattern was lost). A section
  with a hit exactly on a 48-steps-a-beat position that is off the 32nd grid gets `stepsPerBar: 192` and 192
  characters a bar. Older library patterns that write triplets as rounded decimals (1.667) still round to 32nds.
- Engine (`apps/web/wasm/engine`, the browser build and the native `casperaki_render` for server renders): reads
  `stepsPerBar` (32 or 192; anything else throws), builds the section's step clip at that resolution and spreads
  32-step base patterns and fills onto it. Velocity: a step on a 32nd keeps the legacy position velocity; a step between
  32nds plays as a step between the beats.
- The JUCE `casperaki_engine` is not on the render path and is unchanged.

## Repeating the measurement

`packages/arrangement/scripts/drum-reference/` (run with the hum venv, which has librosa, scipy and Beat This!):
`measure_hits.py <drums.wav> <beats.json> <bar seconds> <name>` → `regrid.py <hits.json>` →
`show.py <hits.json> <first bar> <last bar>` (bar-by-bar map) and `fold.py <hits.json> <cycle bars> "<bar list>" <min share>`
(how often each 1/24-beat slot is hit). Beats come from `apps/brain/python/beat_track.py`.
