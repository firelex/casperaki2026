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

## Arrangement and production (measured 2026-12-02, four-stem Demucs split)

Per-bar level of each stem (drums, bass, vocals, other), the mix's loudness (ffmpeg EBU R128), spectrum, stereo width
(side against mid), the level across one beat (ducking), and the bass line (pYIN on the bass stem). Script:
`packages/arrangement/scripts/drum-reference/arrangement.py`.

| | Song A (121 bpm, 98 bars) | Song B (140 bpm, 115 bars) |
|---|---|---|
| Loudness | -7.0 LUFS, range 4.7 LU | -8.0 LUFS, range 5.9 LU |
| Tone | 8-16 kHz 13.5 dB under the sub band | dark: 8-16 kHz 20 dB under the sub band |
| Balance (stem vs mix) | bass -3.5, drums -6.7, vocals -7.7, synths -11.7 dB | 808 -1.5 (the loudest thing), vocals -10, drums -11, keys -12.6 dB |
| Stereo | drums and bass mono, synths very wide, vocals a little wide | the same |
| Ducking | at most 3 dB, none audible | none |
| Chords | F#-B-G-A, one a bar, the whole song; bridge G-E-B-B | C-B-A-A-F-C-G-G, one a bar, the whole song |
| Bass | short notes (median 0.28 beat), on the chord root | 808: long notes (median 1.6 beats), slides |
| Form | 1-bar intro; verse with the bass 10 dB down; pre-chorus with the bass up; a 1-2 bar stop before every chorus (bass and kick out, a riser); bridge with the drums 9 dB down and almost no hats; a bar of voice alone before the last chorus, whose synths are 4-5 dB louder than the earlier choruses | 8-bar piano intro; every 4th bar no kick, no snare on 3 and the vocal rests; two 8-bar sections without hats, the drums stopping in their 7th bar; a 2-bar break with the bass out; 8-bar fade-out that also darkens (low-pass) |

The drum generator's trap flavour does not yet leave out bar 4's kick (Song B: kick on 1, kick on 3, kick on 1, no kick).

## Built into Casperaki Pop (2026-12-02)

Owner: "build this all into the casperaki pop style", then "My rules don't matter - we should imitate the songs." Recipe
fields in `packages/song-schema/src/genres.ts` (each a hook other recipes can use):

- **Trap verses breathe every 4th bar** (`casperakiPopTrap`): kick on 1, on 3 (75%), on 1, then none.
- **`vocalSpace: { restBeats: 4, shortLineMaxSyllables: 7 }`**: lyrics written first leave the 4th bar of every 4 empty
  (every second 2-bar line ends a bar early; the next line's pickup may start in its last beat), room for the vocal
  effects, which go where the voice rests (a gap of a beat or more after the sung end). The recut (`recut.ts`,
  `restBeats`) does the timing; the lyric writer is told every second line is short and the check enforces it
  (`checkFreeLyrics`, `lyricsFirst.ts`). Songs already written keep their stored rhythm until New rhythm or new lyrics.
- **`chorusStop`**: the last bar of every section before a chorus (back-to-back choruses too, as in "Need For Speed")
  has no kick and no bass; bass notes are cut at the bar (`arrangement-polish/chorus-stop.ts`, last step of
  `arrangeParts`). The riser before a chorus was already there.
- **`bass808: { sectionTypes: ['verse'] }`**: the verse bass is a note on every kick of the drums' first two bars, held to
  the next kick (`select808BassPattern`), exempt from the legacy bass overrides.
- **Bridge stripped back**: drum style `casperaki-pop-bridge` (the pop kick and a clap on 2 and 4, no snare, no hats) and
  `sectionParts.bridge` = drums, bass and one more part (the always-playing guitar and pluck too give way here).
- **`lastChorusLayer`**: the last chorus gets a bright lead synth that plays nowhere else (added after every other
  lane, so the rest of the song is unchanged).

Not built: B's darker, 808-heavy mix. Mastering to "Your Love Is My Drug" sets the song's tone, and the mix is per song,
not per section.

## Lessons from "Casper Pop – new arrangement" (owner 2026-12-02/03)

The owner reworked "Casper Pop" over twelve versions and approved one ("Perfect."; kept in
`reference-songs/casper-pop-new-arrangement-12-no-bridge-claps`). What the feedback taught goes in as small random
nudges, not fixed rules (owner 2026-12-03: "keeping it random so not making it just like I said every time. Be gentle
in how you modify the algorithm, it works pretty well as it is"). Songs made since 2026-12-03 carry the mark
`recipeLessons` (`freshGenerateParams`); songs made before regenerate as they were. Each coin draws from its own
stream, so the rest of a song comes out as before.

- **The approved chorus fill is in the fill vocabulary** as the figure `ghostPush` (the clap drops out, one snare on an
  off 16th; mostly the "e" after the window's first beat, as approved). Electronic-kit songs (Bright Pop, Dance,
  Schlager and the recipes on them) made since may draw it, like any other figure.
- **Casperaki Pop** (`casperakiPop.lessons`):
  - the bridge holds one long bass note a bar in half the songs ("can we have long bass notes in the bridge?");
  - the bridge draws its drums from the stripped-back bridge or a plain one, a kick on every beat and hats on every
    beat (`casperaki-pop-bridge-plain`: "The syncopated bass drum in the bridge isn't ideal");
  - each bridge fill but the last is left out half the time ("Remove the clap pattern at 2:24");
  - every chorus plays the first chorus's fills, drawn at random per song as before (the owner chose one chorus fill
    "in all choruses"; 2026-12-03: "Make the choruses consistent");
  - a section getting rap words for the first time gets, by chance, trap drums (`casperaki-pop-rap`, the verse's trap
    flavour, or `authored-urban-trap-hats`; 60%) and a light one-beat stutter as its mid fill (50%): "a trap hi-hat ...
    the one from the verse", "Is the clap fill in the rap too busy?". Only that section's drums and bass change, when
    the words are written, so the rap is made over them.

## Lessons from "Hold Me Now 2" (owner 2026-12-04)

- **The guitar edgier, not louder** (`casperakiPop.mix.inserts.electricGuitars`): Airwindows Huge at full drive
  ([1, 0.9]), then Console8SubOut ([0.156]) as a gain stage. Huge alone raised the guitar bus from −25.5 to −12.6 LUFS
  (measured on a solo render), so a lane fader cut (which sits before it) cannot compensate; 0.148 is the old level,
  0.156 about 1 dB above it ("guitar 1 dB up"). New Casperaki Pop songs start with this mix.
- **Strings as chorus accents** (`casperakiPop.lessons.chorusStringAccents`, 30% of songs; first 60%, owner: "60% is too many"): a "PopStrings" lane
  (staccato strings, edm string stabs bank) joins every chorus, and `arrangement-polish/string-accents.ts` makes its
  part a few 1/16 stabs of the bank pattern's chords on syncopated beats: the approved two-bar rhythm (1, "and" of 2,
  "and" of 4 | "and" of 3) twice as often as either of two neighbours; no strings in bars 4 and 8 ("get rid of the
  strings at the end of the first half and end of the chorus"); the low doubling left out. Rejected on the way: 16th
  patterns, hip-hop double stabs, "Toxic"-like runs, a higher register.
- **The strings' mix** (`casperakiPop.mix.lanes.PopStrings`): −3 dB, reverb send −6 dB ("a reverb bloom"), delay −18 dB.
- **Bright Pop too** (owner 2026-12-04, `BASE_GENRE_RECIPES.brightPop`): the chorus string accents in 20% of new songs
  and the same mix (the driven guitar in every new song, the strings' level and sends); shared constants
  `EDGY_GUITAR_INSERTS` and `CHORUS_STRINGS_MIX` in genres.ts.
