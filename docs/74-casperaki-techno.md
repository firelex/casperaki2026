# 74 — Casperaki Techno and imported sample packs

Owner, 2026-12-02: "We started to work on a new casperaki techno genre. I uploaded some sounds ... Can you give them
the usual treatment as per the legacy app (time-stretch, pitch-shift as needed), annotate sounds, put them in the DB,
etc. And then see if we can do a song with it?" The pack: "FREE Riemann Techno Starter Sample Pack 2026"
(Riemann Kollektion; cleared for commercial use, see the pack's `Info - please read.txt`). Owner's choices: tonal loops
get their own loop lane (techno tempo range, every key); chord one-shots become a chord-stab instrument.

## The treatment (as the legacy library was built)

The legacy library holds pre-rendered variants: loops time-stretched to every bpm, keyed loops also pitch-shifted to
all 12 keys, with Rubber Band (`datigator-instruments/loopStretcher/loopStretcher.js`, `fxAtmosphereStretcher.js`:
`rubberband --tempo <from>:<to> [--pitch <semitones>] --fine --formant`, shifts within -6..+5 semitones). The brain
picks the copy made for the song's tempo (and key); the engine never stretches. The new scripts do the same, with the
Windows `rubberband-r3.exe` (3.1.2) that sits in `loopStretcher/rubberband/`, run from WSL:

| Script (`packages/arrangement/scripts/techno-sounds/`) | What | Out |
|---|---|---|
| `import-loops.py` | drum loops (beat, groove, kick, clap, snare, hats, ride, percussion, top): cut to whole bars, stretched to 120-150 bpm, -24 LUFS | `percussionLoops/percussionLoopsElectronic_120-160bpm/` (84 loops × 31 tempos) |
| `import-tonal-loops.py` | chord, synth, bass, pad, drone and atmosphere loops: every key × 125-145 bpm; fx and texture loops: tempos only | `tonalLoops/tonalLoops<Kind>/` (48 keyed loops × 12 × 21 + 11 × 21) |
| `import-oneshots.py` | drums (peak -1 dBFS, as the library's), fx impacts (-24 LUFS, duration and climax into `fxMetadata.json`), basses and synth/chord stabs played across the library's note grids (`bassNotes.json`, `padAndSynthNotes.json`) by Rubber Band pitch shifts, -24 LUFS | the families' folders |

All files are 256 kb/s MP3, named as the library's: `{family} - {lowLevel} - techno - riemann - {preset}[ - {key}].mp3`.
Each script writes a manifest (catalog fields + disk path) for the catalog import.

Annotation (`info`, first word is what the selection reads):
- drum loops: `top`, `hats`, `percussion`, `ride`, `kick`, `clap`, `snare`, `full beat`; bars; source file;
- tonal loops: `minor`, `major`, `unsure` or `unpitched`; bars; the recorded key and where it came from (the pack's
  file-name label, else a chroma key estimate); the shift; source file;
- one-shots: what it is (kick, closed/open hat by length, percussion high/low by brightness, pluck bass, synth stab,
  `chord stab, minor|major`), the recorded MIDI note for tonal ones; source file.

Corrections found while measuring: `FMSS_Bass_01` is labelled A but sounds A#; `FMSS_Chord_11` is labelled Eb but is
a C minor chord; `MG2_Clap_Loop_11` is labelled 142 bpm but is 4 bars at 140. Not imported: `BT10_Noise_04` (a noise
texture with two swells) and `BT10_Noise_13` (steady noise): neither is a riser nor a reverse with one climax.

## The catalog (the "DB")

- New family `tonalLoops`, new style `techno` (`catalog/types.ts`, `build-snapshot.ts`), new `source: 'import'`.
- `scripts/add-library-sounds.mjs <manifest...>` adds a manifest's rows to `data/instrument-catalog.union.json`
  (`catalog/add-imports.ts`: same ids as the workbook rows, synthetic source rows from 2,000,000, every row must
  reproduce its file's path under the audit's naming rule; applying a manifest twice adds nothing). Then
  `node scripts/audit-sample-library.mjs`: the brain uses audited rows only, and refuses a stale audit.
- The xlsx round-trip carries `source: 'import'`.

## Casperaki Techno (`casperakiTechno`, packages/song-schema/src/genres.ts)

Base EDM. 125-145 bpm (a recipe may now have its own `tempoRange`), one minor chord (`chordLoop ['vi']`, read in the
major key) through every section, EDM's club drum styles, fitted rolling/offbeat bass, stabs, drop, sidechain pump.

New recipe hooks:
- `soundStyle: 'techno'`: tonal lanes take the pack's sounds first (pluck basses, synth and chord stabs), else EDM's.
  Chord stabs only for the pluck; their stabs play the chord's root alone (`club-lines.ts`), as the sample holds the
  chord.
- `drumLibrary: { style: 'techno' }` (every techno pack) for kick, snare, clap and hats (not cymbals: crashes share that family).
- `loops` (by style, so every techno pack): a drum loop (`top`, `hats`, `percussion` or `ride`: never one with a kick or other low end) and a tonal loop (chord, synth,
  drone, pad or atmosphere) in the key and mode of the song's chord, both at the song's tempo
  (`selection/index.ts selectRecipeLoops`; throws when the library has none).
- `partsPlan: 'techno'` (`selection/techno-parts.ts`): DJ intro and outro = beat + drum loop; groove = beat, bass, both
  loops; build = beat, bass, stab, tonal loop; drop = everything (pad in half the songs); breakdown = tonal loop and
  pad, no kick, no bass.

The tonal loop is a second engine loop lane ("Tonal Loop"); the engine adapter mixes it as the instrument it stands in
for (`engine-adapter/src/loops.ts`: chord/synth → `synthsPlucked`, pad/drone/atmosphere → `synthsSoftPad`,
bass → `bassesSynthSub`), so the engine's volume tables and FX groups apply unchanged.

## Open

- The drum kit is the first Riemann sound by id for each role in every song (as Dr. Luke's is for Casperaki Pop); a
  per-song draw among the 16 kicks would add variety.
- No techno mastering reference yet (uses "I Don't Wanna Wait").
- More packs (Loopmasters Deep Trance Techno, Trance Fragments, Techno Intoxication, Psy Trance v1/v2) to import the
  same way.

## Generated tonal parts instead of tonal loops (later 2026-12-02)

Owner, on whether pre-rendered loops are right for techno: "Take out the tonal parts then and build a pattern
generator, which probably is going to be more flexible". The chord, synth, bass and pad loops locked a song to one
chord, cost 38,052 key-and-tempo copies (63,086 catalog rows, the brain tests slowed past their limits) and stretched
audibly at the extremes. They were removed from the library (moved to `D:\casperaki-removed\2026-12-02-tonal-loops`,
re-creatable from `~/casperaki-incoming`) and from the catalog (`scripts/remove-library-sounds.mjs`; 25,033 rows).

- Kept: the drum loops (tempo copies only) and the drone, atmosphere, fx and texture loops: the "texture loop" in the
  song's key (`loops.tonalKinds: ['Drone', 'Atmo']`, +6 dB starting trim).
- Harmony: short minor progressions, one chord a bar (`chordLoopChoices`: i, i-VI, i-VII, i-VI-i-VII, i-iv), every one
  starting on i, the texture loop's key.
- The sequence (`arrangement-polish/techno-lines.ts`, recipe `sequence: true`): techno's repeating synth figure on its
  own synths-class track (a techno pluck, never a chord stab), one figure per song: rolling 16ths, off-beat root and
  fifth, a climbing arpeggio, a pedal, or a two-bar chord-tone motif; written in chord-relative steps so it follows
  every chord; thinned in the groove, full in the build (rolling into the drop) and the drop, a long chord tone a beat in
  the breakdown; none in the DJ intro and outro. +10 dB starting trim (it measured 20 dB under the mix in the drop).
- Plucks must sound at once: a sound filed as a pluck needs an attack under 50 ms (pack_analysis `attack`); four slow
  ones were refiled as pads and a chord stab with a 513 ms attack removed.

Next: a filter envelope per note in the sampler, for an acid line.

## Drum-led (later 2026-12-02)

Owner: "I seem to also recall techno songs with busier drums - ours is very synth heavy and just bass and a very soft
loop sometimes". Techno now has its own drums (`drums-authored.ts` technoIntro / technoGroove / technoBuild /
technoDrop, styles `techno-*` in bank-index.json): a kick on every beat, the clap on 2 and 4, closed hats in 16ths and
an open hat on every &, a shaker on the 16ths between; the drop adds a ride on the 8ths and a 3+3+2 percussion figure;
the build rolls the snare from 8ths to 16ths to 32nds. The starting mix: drum loop +6 dB, sequence +4, pad -4. With the
drums muted, the rest measures about 10 dB under the full mix.

Cymbals by role (`drums/kit.ts ROLE_KINDS`, every genre): crashes from crash hits, the ride from rides. Every genre's
crash and ride had been one sound, the family's first: an ambient swell (ballad), a reverse cymbal (EDM, techno), a ride
as the crash (pop, rock, latin, schlager). Techno takes its cymbals from its packs; seven reversed crashes of Deep
Trance Techno were refiled as reverse cymbals (the plan now files a crash loudest late as one).

## Against the references (later 2026-12-02)

Owner: "Our techno doesn't feel quite right, structurally yes, but sound wise not", with three reference DJ mixes:
a Berlin deep-techno mix ("This is Berlin techno"), a melodic techno mix and a mix of techno remixes of pop songs.
Six 45-second excerpts of each through Demucs (htdemucs_ft) and the same measurements as ours (stem levels against the
mix, the synths' pulse, onsets, vocal pitch):

| | Berlin | Melodic | Pop remixes | Ours before |
|---|---|---|---|---|
| tempo | 123 bpm, D minor throughout | ~129 | 152-161 | 132 |
| bass | 60-150 Hz (brightness 69-94 Hz), nothing above 500 Hz | | | 45-58 Hz (an octave too low) |
| synths against the mix | -9 to -15 dB | -5 to -13 | -9 to -18 | -17 to -20 |
| synth swing a beat (sidechain pump) | 12-27 dB | 16-27 | 14-31 | |
| vocals | none | now and then, natural pitch | -10 to -17 dB, pitched up (median 300-410 Hz: sped up) | |

Bass and drums are separate groups in our mix (bass bus; kicks, drums, snares, toms, percussion buses); Demucs put our
short bass into its drum stem, so ours were measured by rendering each group alone. Changes, Casperaki Techno only:
the bass an octave up and never above B2 as heard (`bassRegister`; the engine sounds a written bass note an octave
lower, as the library grid does), its bus saturation (Huge) 0.8 to 0.35; the synths duck 12 dB on every beat
(`sidechainPump.synthsDb`, was 4) and sit louder (sequence +8, stab +4); default tempo 127 (125-138). After: bass
91-115 Hz, synths -13.6 to -16 dB with a 16-26 dB swing a beat.

Not built: the melodic and pop-remix styles are different genres (the owner: "our techno style is also a genre, fine").
