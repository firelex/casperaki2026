# Metre code map: every place that assumes 4 beats per bar

Scope: repo /home/roli79/apps/casperaki at HEAD 032f58c1 (feat/full-flow worktree) plus sibling /home/roli79/apps/casperaki_engine.
Nothing was changed. Counts are lines matching a broad regex (named constants, `bars * 4`, `% 4`, `/ 4` on beats or bars, `4 * 60`,
`chords[`, 32/192 drum steps, "4/4"), comments and test files excluded; they are approximate (a few false positives, a few misses
where the 4 is hidden behind a helper). The generated appendix at the end lists every matched line per area.

Design reminder: a beat is a quarter note everywhere; a bar is 3 beats in 3/4 and in 6/8, 4 in 4/4.

## 0. Shared facts

* There is NO time-signature field anywhere in the Song schema today (packages/song-schema/src/schemas/song.ts:27-31 has key, bpm, genre, ...).
  `grep timeSignature` finds only: packages/arrangement/src/structure/real-forms.ts (reads it from reference songs and drops it, "metreChange"),
  the reference/transcription JSON data (packages/arrangement/data/**: 373x "4/4", 48x "2/4", 27x "2/2", 14x "3/4", 6x "6/8", 4x "6/4", 2x "12/8"),
  and the piano/drum SCHOOLS, which already carry `meter: 3 | 4` (see section 7).
* Chords per bar are stored ONE ENTRY PER BEAT (4 symbols in a bar): packages/song-schema/src/schemas/structure.ts:4-8 ("one entry per beat",
  `chords: z.array(ChordSymbolSchema)`, no length constraint). Readers look up `chords[Math.min(chords.length-1, Math.floor(beat))]`; the C++ engine
  does `chords[(int)trunc(time)]` after wrapping time at 4.0. So a 3-beat bar needs 3 entries and every reader that wraps at 4 must wrap at 3.
* Beat positions inside a bar are the string keys of `bar.notes` (BarBeatSchema, packages/song-schema/src/schemas/common.ts:7, regex only, no upper bound).
* Drum grids: "legacy" 32 steps per bar (8 per beat, 32nd notes) and "fine" 192 steps per bar (48 per beat). Both are bar = 4 beats. 3-beat bar = 24 / 144 steps.
  Engine hard-rejects any stepsPerBar other than 32 or 192 (Drums.h:124-127, Resolver.h:889-894).
* Time is carried in seconds in livePlayer (apps/web/src/audio/livePlayer.ts has no 4-beat assumption; its 23 hits are "meter worker" loudness meters).

### Where `beatsPerBar(timeSignature)` should live

Package dependency order (from package.json files):
  song-schema (leaf: zod only)  <-  song-edit, arrangement, engine-adapter, apps/brain, apps/web, apps/engine-spike
  music-theory (leaf: no deps)  <-  arrangement, apps/brain, apps/web   (NOT song-schema, NOT song-edit, NOT engine-adapter)
  arrangement -> music-theory + song-schema;  engine-adapter -> arrangement + song-schema;  song-edit -> song-schema.
No package depends on both-in-order beyond that, and there is no cycle risk either way.

Recommendation: packages/song-schema (new file packages/song-schema/src/time-signature.ts, re-exported from src/index.ts), because
 1. the `timeSignature` field itself is added to SongSchema there, so the type/enum ('4/4' | '3/4' | '6/8') must live there anyway;
 2. song-schema is the only package every TS consumer already imports (arrangement, engine-adapter, song-edit, brain, web, engine-spike);
 3. song-schema's own six files (pickup.ts, line-takes.ts, lyric-lines.ts, sung-lines.ts, sung-ends.ts, vocal-fx-moments.ts, plus vocal-fx.ts:185)
    each define a private `BEATS_PER_BAR = 4` and cannot import music-theory today (not a dependency).
Keep music-theory's `beatsPerBar()` (packages/music-theory/src/time.ts:12) as a thin wrapper, widened to `beatsPerBar(ts = '4/4')`; its only callers are
packages/arrangement/src/chords/index.ts:101 and packages/arrangement/src/edits/section-chords.ts:34 (and tests). If you would rather keep it in
music-theory, song-schema, song-edit and engine-adapter each need a new workspace dependency on it (music-theory has none of its own, so no cycle).

### How the C++ engine reads the song

* Entry: `Resolver` in apps/web/wasm/engine/src/Resolver.h. The constructor parses the song JSON string into `json song_` (nlohmann) around lines 60-100
  (also keeps an `ordered_json` copy, `orderedSong()` at line 920). It reads top-level keys with `song_.value("tempo", 120.0)` (line 98, again line 412),
  `genre`, `key`, `renderSeeds`, `structure` (array of `{segment, bars:[{chords:[...]}]}`), and instruments from separate `inst-N.json` strings.
* Struct to extend: `Resolver::Segment` (Resolver.h:145-150: name, bars*, numBars, startBeat) built in `buildSegments()` (Resolver.h:180-191); and the
  `static constexpr double BEATS_PER_BAR = 4.0` at Resolver.h:136. Plan: parse `song_.value("timeSignature","4/4")` once, store `beatsPerBar_` (member, replaces the
  static), and pass it to Tonal.h/Guitar.h helpers which today hard-code 4.
* Writer side (the "song.json" the engine consumes): `toEngineFixture` in packages/engine-adapter/src/index.ts:1097; the envelope is filled at
  index.ts:1105 (`envelope.tempo = song.bpm`) and :1110 (`renderSeeds`), structure at index.ts:1157-1163. A new `envelope.timeSignature` goes next to `tempo`.
* The legacy engine in ../casperaki_engine reads the same JSON in Source/sequencer/Sequencer.cpp:386 (`songData["tempo"]`).

## Areas

### 1. packages/song-schema  (about 18 matched lines in 7 files; plus 0 schema fields)
Tests: packages/song-schema/test/*.spec.ts (pickup.spec, sung-lines.spec, line-room.spec, line-takes-async.spec, vocal-fx-moments.spec, schema.spec, canonical.spec, json-schema.spec, adapters.spec).
Bar length in beats (each file has its own private `const BEATS_PER_BAR = 4`):
* src/pickup.ts:9, :15, :16 — beat -> {bar, beat-in-bar} split by dividing by 4.
* src/lyric-lines.ts:15, :76 (`start = barIndex*4 + beat`), :112 (`span = LINE_BARS*4`).
* src/sung-lines.ts:22, :94 (`barIndex*4 + key`).
* src/sung-ends.ts:27, :37 (`span = LINE_BARS*4`), :39 (`floor(start/4)/LINE_BARS` line blocks).
* src/line-takes.ts:11, :109 and :218 (section beats = bars.length*4, used for the take fingerprint and as-sung timing).
* src/vocal-fx-moments.ts:71, :243, :251; :560 raw `first.start - floor(first.start/4 ...)*4` (swell must start in bar's first beat).
* src/vocal-fx.ts:185 — `beats += s.bars.length * 4` (raw 4).
Phrase length: LINE_BARS (2 bars) used with the constant above, so a 2-bar line becomes 6 beats in 3/4.
Chord per beat: src/schemas/structure.ts:4-8 (`chords: z.array(ChordSymbolSchema)`, "one entry per beat", no length check), src/schemas/notes.ts:160 (Bar.chords optional).
No time-signature field: src/schemas/song.ts:27-31 is where `timeSignature` would be added (also json-schema/generate.ts output and schemaVersion in src/version.ts, canonical/normalize.ts).
Not 4-beat related (false positives): genres.ts section lengths in bars (8/16/32), stress.ts note names.

### 2. packages/music-theory  (4 lines, 1 file)
Tests: packages/music-theory/test/time.spec.ts (asserts beatsPerBar() === 4, barsToBeats(2) === 8, barsToSeconds(2,120) === 4).
* src/time.ts:10 `const BEATS_PER_BAR = 4; // brain only supports 4/4 today; the engine ditto`
* src/time.ts:12-14 `export function beatsPerBar(): number` (no argument), exported at src/index.ts:31
* src/time.ts:35 `barsToBeats(bars)`, :41 `barsToSeconds(bars, bpm)` — no callers outside tests.
Callers of beatsPerBar(): arrangement/src/chords/index.ts:101, arrangement/src/edits/section-chords.ts:34.

### 3. packages/arrangement  (about 334 matched lines in 67 files; also packages/song-edit 4 lines)
Tests: packages/arrangement/test/ has ~151 top-level spec files (plus subfolders); the ones that pin 4 beats: chords.spec.ts:63 (every bar has beatsPerBar() chords),
orchestrate.spec.ts:110,:192, pad-bank.spec.ts:213, drums-bank.spec.ts:183, bass-bank.spec.ts:180, keys-bank.spec.ts:228, patterns.spec.ts:130, vocals.spec.ts:143,
plus brass-writer/, edm-builds.spec, fill-vocabulary.spec, clashes.spec, drum-exercise.spec, chord-tones.spec, line-takes.spec, catchy-*.spec, piano-exercise.spec,
real-forms (structure) tests. Also apps/engine-spike/test/brain-roundtrip.spec.ts:200 (`bar.chords.length` toBe 4).

(a) Per-file `const BEATS_PER_BAR = 4` / `BAR_BEATS` / `BEATS_PER_BAR_LEGACY` / `CENTERED_BEATS_PER_BAR` (16 files declare their own copy):
 arrangement-polish/sidechain-pump.ts:15; chorus-stop.ts:14; drop.ts:18; clashes.ts:55; thin-sections.ts:72; edm-builds.ts:65; brass-answers.ts:34;
 brass-writer/breaths.ts:10 (exported, re-imported by figures, latin-accents (CYCLE_BEATS = 2*BEATS_PER_BAR), index, styles, write);
 patterns/answering-lines.ts:21; patterns/chord-tones.ts:34; patterns/bass-bank.ts:197 (BEATS_PER_BAR_LEGACY, exported :287 as BASS_BEATS_PER_LEGACY_BAR);
 patterns/keys-bank.ts:316 (exported :453); patterns/drums-bank.ts:253 (exported :389 as BEATS_PER_LEGACY_BAR); patterns/bass-generators.ts:275 (CENTERED_BEATS_PER_BAR);
 edits/lead-melody-copy.ts:13; edits/empty-song.ts:13; edits/lead-pitch.ts:21; edits/ai-melody-edit.ts:21; edits/drum-exercise.ts:24; edits/played-melody.ts:15; edits/vocal-edits.ts:1193;
 vocals/recut.ts:44; vocals/written-lyrics.ts:939; vocals/sung-melody.ts:21; vocals/ai-melody.ts:16; vocals/catchy/repair.ts:25 (BAR_BEATS).
(b) Phrase / line length (LINE_BEATS = 8, i.e. a 2-bar line):
 vocals/catchy/measure.ts:21 (exported), profile-rules.ts:24, profile-build.ts:14, children-rules.ts:17, vocals/precedents.ts:1526; consumers vocals/catchy/cost.ts:9,:116, measure.ts:33,:35,:53, choose.ts:221-223,:384-386.
 Also PHRASE_BARS / PERIOD_BARS (brass-writer/breaths.ts), LINE_BARS (song-schema), vocals/scaffolding.ts:144 (`(barIndex+1) % 4` = 4-bar phrase, not beats: fine).
(c) Chord-per-beat lookup (`chords[min(len-1, floor(beat))]`):
 patterns/chord-tones.ts:219; patterns/answering-lines.ts:112-113; arrangement-polish/club-lines.ts:53,:70; techno-lines.ts:82; vocals/hook-text.ts:159; vocals/index.ts:241;
 vocals/backing.ts:276-278; edits/adlibs.ts:74 (`bars[floor(b/4)].chords[b % 4]`); edits/section-chords.ts:34-37 (a bar takes 1, 2 or `beatsPerBar()` chords: 3 is not divisible by 2);
 hum/user-chorus.ts:63-65; hum/chord-fit.ts:79,:110 (`beat % 4`); transitions/sound.ts:103; arrangement-polish/follow-melody.ts:305; brass-writer/figures.ts:131-132; brass-answers.ts:137-142.
 Chord generation, 4 per bar: chords/index.ts:101 (beatsPerBar()), :241 (`Array.from({length:4}...)`, progression bank entries), :271 (`floor(lengthInBars/4)*4` is bars, not beats).
 Strict length: edits/ai-melody-edit.ts:27 `z.array(...).length(BEATS_PER_BAR)` (AI sections' chords must be exactly 4 per bar).
(d) Bar index / beat-in-bar from an absolute beat (`floor(x/4)`, `x % 4`):
 patterns/keys-bank.ts:213-214; patterns/piano-bank.ts:395-396,:428-429; patterns/orchestral-bank.ts:328-329; patterns/synths.ts:526-527,:537; patterns/bass-generators.ts:320-321,:332;
 patterns/bass-bank.ts:209; patterns/bass.ts:193-195,:256; patterns/drums.ts:112-115; arrangement-polish/overrides.ts:570-572; edits/vocal-piano.ts:191-193,:246 (note: already has a 3|4 `meter` for the piano school, :231-233);
 edits/vocal-edits.ts:1079,:1206; vocals/index.ts:232-247; vocals/scaffolding.ts:126; vocals/fit.ts:64; vocals/precedents.ts:658,:670; vocals/hook-text.ts:100 (`pos % 4 !== 0` bar line check),:161,:226; vocals/catchy/profile-rules.ts:183-184,:444; vocals/catchy/repair.ts:162 (`n.start % 4` stress).
(e) Drum step grid:
 patterns/drums-algo.ts: 32 steps a bar, 8 per beat everywhere (`offset*32 + item*8` lines 110-135,188,425-510; `substring(0,32)` :91; 64-char 2-bar strings :37; `i*4` 16th loops :226-230,:288,:338-380).
 patterns/drums-bank.ts:264-265 (`slots/32` bars); patterns/drums-authored.ts: beat positions in a 4-bar (16-beat) cycle, `bar*4` at :118,:154,:206,:224,:242,:284,:299,:342,:382,:405,:421, loops to 16 at :232,:353,:365,:370,:450,:461, 48 steps a beat at :99-100.
 arrangement-polish/fill-vocabulary.ts:15 `SLOTS_PER_BAR = 32` (every fill is placed in the last N slots of a 32-slot bar; :97,:231,:333,:354); edm-builds.ts:37,:121-141 (stepsPerBar 192, `perBeat = spb/BEATS_PER_BAR`, `rollBeats*3*perBeat/4`).
 arrangement-polish/clashes.ts:83,:142 (`b*16 + round(beat*4)`, 16 sixteenths a bar); techno-lines.ts:60,:105-110 (`16` steps, `at % 4`, `step/4`).
(f) Section / total length in beats or seconds:
 structure/genre-forms.ts:224 `secondsOf = bars*4*60/bpm`; edits/empty-song.ts:35; arrangement-polish/sidechain-pump.ts:40,:103,:127; chorus-stop.ts:27,:33; drop.ts:45,:50,:77; thin-sections.ts:105-157; clashes.ts:120-124;
 brass-writer/index.ts:206, write.ts:51,:75-76, breaths.ts:71,:84-85; brass-answers.ts:62,:81,:119,:137-141; answering-lines.ts:56,:67,:78,:110,:152-153,:166,:179; vocals/sung-melody.ts:31; vocals/recut.ts:47 (`LINE_STEPS = LINE_BARS*BEATS_PER_BAR*Q`),:217-218;
 edits/lead-pitch.ts:86,:95,:141; lead-melody-copy.ts:70,:77; played-melody.ts:51; ai-melody-edit.ts:37-38; drum-exercise.ts:46-48; vocals/ai-melody.ts:43; hum/user-chorus.ts:28 (`USER_CHORUS_BARS*4`).
(g) Forms: structure/real-forms.ts:7-8,:21,:82-86 reads `timeSignature` but drops it ("the generator has no per-section key or metre yet"); real-forms.ts:62,:175 round to multiples of 4 bars (bars, not beats).
packages/song-edit/src/index.ts:329-330 (`bars.length * 4 * secPerBeat`), :366-374 (`STEPS_PER_BAR = 32`, "drum step is outside 0..31"). Tests: packages/song-edit/test/song-edit.spec.ts.

### 4. packages/engine-adapter  (about 28 matched lines in 4 files)
Tests: packages/engine-adapter/test/ (drum-grid.spec, to-engine-fixture.spec, transitions.spec, transitions-wiring.spec, signal-processors.spec, guitars.spec, virtual-guitarist-chord.spec, edm-seed.spec, all-genre.spec).
Where the engine JSON is made: src/index.ts:1097 `toEngineFixture`, :1105 `envelope.tempo`, :1157-1163 structure with `chords: [...bar.chords]` copied verbatim.
* src/index.ts:1411 `const barSec = beatSec * 4`; :1415, :1429 (segment/lead seconds), :1525 (`lead * 32` drum-step offset for lead-in attack).
* src/index.ts:2325 `DRUM_STEPS_PER_BAR = 32`, :2327 `DRUM_FINE_STEPS_PER_BAR = 192`, :2346-2348 (fine detect `/4`), :2356-2364 (`grid = bars*stepsPerBar`, `idx = round(beat*stepsPerBar/4)`: the `/4` is beats-per-bar), :619-620, :1249-1263, :1458 (stepsPerBar passthrough).
* src/signal-processors.ts:103 `segLenSec = bars*4*60/tempo`; :140 `(bars + 1/32)*4*60/tempo`.
* src/transitions.ts:560 `(segmentBars - ssp/32)*4*60/tempo`; :561 `3*4*60/tempo` (a 3-bar decay); :414,:433,:480 stepsPerBar plumbing.
* src/guitars.ts:392 `chords[beat]` (chord symbol by beat index into the bar's array); virtual-guitarist-chord.ts (chord by position).
Transition `sequenceStartPosition` is in 1/8-beat units (`/ 8`) in the engine (Resolver.h:269,:785,:904) and `/32` per bar in the adapter (bar = 32 units): a 3-beat bar is 24 units.

### 5. apps/web/wasm/engine (C++)  (about 37 matched lines in 5 files)
Tests: apps/web/wasm/engine/test/*.cpp (drum_velocity_test, tonal_velocity_test, build_roll_test, transition_pattern_test, guitar_strum_position_test, arpeggio_test, lanes_test, audio_clips_test, fixed_velocity_test, realsample_test) and scripts/validate-resolution.mjs, validate-wasm-parity.mjs, validate-fx-parity.mjs.
Bar length in beats (Resolver.h):
* Resolver.h:136 `static constexpr double BEATS_PER_BAR = 4.0;`  (comment :93-95 "4/4 throughout, a single tempo inserted at beat 0")
* :105 `lengthSec`; :188 `accBeats` (segment startBeat); :387, :473, :596, :711, :905 (clip end = start + bars*BEATS_PER_BAR*secPerBeat_); :534 `beats = numBars*BEATS_PER_BAR + stretch`.
Chord-per-beat lookup (Tonal.h):
* Tonal.h:71 `while (time >= 4.0) { time -= 4.0; barIndex++; }`  and :75 `chords[(int)trunc(time)]` — the headline site; getChordAtTime.
* Tonal.h:246, :418, :453 and Guitar.h:265-266, :278, :300 `start += (barIndex * 4) + noteTime` — bar to absolute beat.
* Tonal.h:473 `legacyTonalVelocity`: `fmod(fmod(beat,4.0)+4.0, 4.0)`; accents beat 0 (0.8), beat 2 (0.7) (inBar == 2.0), other whole beats 0.6. In 3/4 the "middle of the bar" accent at beat 2 is wrong (and 6/8 wants beat 0 and beat 1.5 in dotted terms; but with the design's 3 quarter beats the secondary accent point is undefined).
Drum step grid:
* Drums.h:121-122 `kDrumStepsPerBar = 32`, `kDrumFineStepsPerBar = 192`; :124-127 pattern spb must be 32 or 192 (throws otherwise); :146 `% 32`; :149 `s == 16` (the bar's middle, backbeat velocity); :150 `s % 8` (beat); :157-160 per32nd scaling.
* Resolver.h:604-605 `segSpb`/`numSteps = segSpb*barsCount`; :889-898 transition pattern `stepsPerBar must be 32 or 192`; :535 `numSteps = 8 * beats` (strums, 8 steps per beat: fine for any bar length); :652-654 fills `barsCount < 16`, `startBar = 3 / 11` (bars not beats).
* ResolvedEvents.h:39,:45 documents 32/192 steps a bar.
Other: audio/Mixer.h:1107 `barSec = 4.0 * secPerBeat_` (loop clips are trimmed to WHOLE BARS at 4 beats: `loopWholeBars`), main_render_wasm.cpp / main_wasm.cpp have no bar constants.
How the field is read: see section 0 ("How the C++ engine reads the song").

### 6. apps/brain/src  (about 78 matched lines in 23 files)
Tests: apps/brain/test/ — rpp.spec.ts, daw-stems.spec.ts, ace-score.spec.ts, drop-chops-riff.spec.ts, drop-lead.spec.ts, empty-song.spec.ts, playback.spec.ts, renders.spec.ts, loudness-check.spec.ts, assistant-explain.spec.ts, hum-fit.spec.ts, music-video-*.spec.ts, casting-video.spec.ts, schools.spec.ts, patterns.spec.ts, mix.spec.ts.
Export metadata (the only "4/4" strings):
* export/rpp.ts:37 `TEMPO ${bpm} 4 4` (REAPER project tempo + time signature, the 3rd/4th numbers are numerator/denominator).
* export/dawExportService.ts:203 `secPerBar = (4*60)/bpm` (REAPER region/section positions), :254 README text "Tempo ${bpm} BPM, 4/4", :265-268 instructions.
* There is NO MIDI export in the brain; MIDI is built in the browser (apps/web/src/export/midi.ts, section 7). No Logic-specific or Tracktion edit export in the brain (Logic = the same stems + .mid). The VST3/edit export lives in ../casperaki_engine (section 9) and apps/casperaki-vst3 (no bar constants).
Bar length in beats (constants): casting/video.ts:52,:63,:113; sing/transcribeTask.ts:72,:195 (+ :211 quantise `*4/60` = 16ths); musicVideo/facts.ts:10,:46-55 (also publishes `beatsPerBar` to the LLM writer: writer.ts:45, :234 checkShotList); musicVideo/input.ts:12,:23;
 sing/dropChops.ts:34 BEATS_PER_BAR, :35 `STEPS_PER_BAR = 16` (sixteenths a bar), :474,:477,:506,:510-517 (chord = `d.bars[barOf].chords[floor((o % 16)/4)]`, `2*STEPS_PER_BAR`);
 video/videoInput.ts:18,:66,:132,:140 (`beatsPerBar` sent to the avatar-video service); ace/aceLayerTask.ts:79,:333; hum/sectionChords.ts:11,:27-28,:51; aiSong/aceScore.ts:44-47,:286,:301-343; assistant/explain.ts:13 and 12 uses (:116-171,:208,:265-293: "bar N beat M", chord by position);
 tasks/tasks.ts:1051 `beatsPerBar: 4`; assistant/summary.ts:21 prompt text "4 beats per bar" and :15 chord list per bar.
Raw `* 4` / `/ 4` on bars or beats: sing/singTask.ts:425; sing/adlibsTask.ts:72; routes/hum.ts:344,:424 (`PHRASE_BARS*4`); hum/fit.ts:64,:96-118,:156-214 (`/4`, PHRASE_BARS*4); render/loudnessCheck.ts:94; routes/patterns.ts:304; aiSong/aiSongTask.ts:83; sounds/enginePreview.ts:136-139 (`/240` = 4*60);
 melodies/melodyLibrary.ts:393-409 (half-bar chords: bars*2 slots, a 3-beat bar has no clean half).
aiSong/aceScore.ts is the AI score reader: METRES = { '4/4':4, C:4, '2/4':2 } (:47); anything else throws "Casperaki songs are in 4/4" (:286); that is the natural place to accept 3/4 and 6/8 from ACE (ace-step has a `time_signature` request param, see section 8).
Singing/lyrics: sing/plan.ts, sing/singTask.ts pass section beats/bars to the vocals service; lyrics/genreHabits.ts `i % 4` are rhyme-scheme indices (false positive).

### 7. apps/web/src  (about 155 matched lines in 42 files)
Tests: apps/web/src/**/*.test.ts(x) — midi-export.test.ts, notation.test.ts, notation-school.test.ts, chord-lane.test.ts, chops-window.test.ts, drum-learn.test.ts, drum-school.test.ts, school-checks.test.ts, song-facts.test.ts,
 live-clock.test.ts, practice-tempo.test.ts, note-entry.test.ts, vocal-fx-timeline.test.tsx, waveform-lane.test.ts, section-scope.test.ts, dragging.test.ts, judges-timing.test.ts.
Bar length constant: editor/sequencerModel.ts:19 `export const BEATS_PER_BAR = 4` (single source for the timeline; imported by TimelineView, ClipDetail, Ruler, TrackCanvas, TrackOverview, soloPlay, MusicVideoView).
 Private copies: editor/songFacts.ts:25, editor/recordTrack.ts:10, editor/sequencer/ChopsWindow.tsx:74, pages/HumSongPage.tsx:51, hum/songTarget.ts:10.
Timeline / bar lines / ruler (display):
 editor/TimelineView.tsx:412 `secondsPerBar = BEATS_PER_BAR*60/bpm` then ~80 uses; :472, :682, :695, :707, :921, :1983, :1995, :2292, :2405, :2480, :2522, :3168-3172; editor/sequencer/Ruler.tsx:307-312 (beat ticks `b % BEATS_PER_BAR`), :397 (beat-in-bar label);
 editor/sequencer/TrackCanvas.tsx:66-67 (bar lines), :199-200 (note x = start/BEATS_PER_BAR*px); TrackOverview.tsx:54,:58,:187; editor/MusicVideoView.tsx:375; layout/WaveformLane.tsx:38 (`totalBars*4*60/bpm`); layout/Transport.tsx:139-140 (bar/beat readout `floor(beats/4)+1`, `beats % 4 + 1`);
 export/ExportDialog.tsx:97 (`60/bpm*4`).
Piano roll / clip detail: editor/sequencer/ClipDetail.tsx:297,:368,:400,:423,:481,:485 (drums edit one bar pattern),:943,:1259-1270 (grid columns, bar highlight),:1497,:1561-1576 (beat ruler `.${b%4+1}`),:1598-1600 (`step = round((start - bar*4)*STEPS_PER_BEAT_32)`),:1645-1702; editor/sequencer/soloPlay.ts:88,:91,:206-207.
 Other grids: editor/sequencer/TabStrip.tsx:37-38, StrumChart.tsx:50-53, DrumLearnView.tsx:24,:59 (`beat % 4`), guitarChords.ts:14-16 (chord by beat `floor(beat/4)`, `(beat%4)/4*bar.length`), noteEntry.ts; patterns/ChordToneGrid.tsx:26, GuitarGrid.tsx:17, DrumGrid.tsx:32,:50 (`s % (4*8)` bar line), BassGrid.tsx:15 (pattern lab); pages/MelodyLibraryPage.tsx:356.
Chord lane: editor/sequencer/ChordLane.tsx:109-117 (`sectionChordMarks`: 16th position from chordsByBar, "the song stores a chord a beat"); editor/sequencerModel.ts:28,:274 (`chordsByBar = seg.bars.map(b => b.chords)`); hum/halfBars.ts:8 (`s*8` sixteenths per half bar), HumChordRow.tsx, hum/HumPianoRoll.tsx:184-239 (bar lines every 4, `/4`), hum/melodyEdit.ts:28-39 (`/4` whole bars), hum/songTarget.ts:35-43.
Click / metronome: editor/sequencer/metronome.ts already takes `meter: 3 | 4` (beatsAhead :20-27, countInClicks :40-43, useMetronome :47; accent = `beat % meter === 0`) and throws for any other value; editor/recordTrack.ts:10,:39-65 count-in + click fixed at 4 (`BEATS_PER_BAR`); pages/HumSongPage.tsx:250-285 click/count-in fixed at 4. Used by pages/SchoolExercisePage.tsx:174,:214.
Score / notation: editor/sequencer/notation.ts — `STEPS_PER_BEAT = 4` (:42); `notesToAbc` has option `meter?: 3 | 4` (:454-474, throws otherwise; emits `M:${meter}/4` :490); `STEPS_PER_BAR = meter*STEPS_PER_BEAT` (:472) and bar-mark maps at :361,:377; the song-view (non-school) path assumes 4; Score.tsx:66,:95,:168-177 passes `meter`. 6/8 is not expressible (`M:6/8` and beaming not supported).
Schools: schools/school.ts:17 `meter: 3 | 4`, :119 `exerciseBeats = bars*meter`; piano/volume1.ts has 3/4 exercises (:453,:474); piano/checks.ts:33-139 validates per meter; piano/follow.ts:58-68; piano/playback.ts:41-44 sends `meter` to POST /api/schools/piano-exercise (brain routes/schools.ts:20 `z.union([3,4])`, arrangement/edits/vocal-piano.ts:231 `pianoExerciseSong`); drums/exercise.ts:18 `meter: 4` (type literal), drums/volume1.ts:171.
MIDI export (browser): export/midi.ts:56 `timeSignatures.push({ ticks: 0, timeSignature: [4, 4] })`; :57 section markers `startBar * 4 * PPQ`. Test: midi-export.test.ts.
Engine event resolve: audio/resolveNotes.ts:63 `DRUM_STEPS_PER_BEAT = 8` (fine for any bar length). audio/livePlayer.ts: none.
Piano roll in the sequencer shares sequencerModel.ts:291,:342-355 (`bar*BEATS_PER_BAR + beat`, `lengthSec/secPerBeat/BEATS_PER_BAR`).

### 8. apps/models  (about 44 matched lines; only bar/beat-timing services)
Tests: services/vocals/tests/ (test_sing, test_transcribe, test_fx, test_add_singer), services/_serving/test_ace_layer_rap.py, test_harness_steps.py, amt/smoke_test.py, hum/smoke_test.py.
* services/_serving/adapters/amt.py:36 `BEATS_PER_BAR = 4`; :121,:130,:167 (`x % BEATS_PER_BAR == 0` cut points),:199,:217,:248-323 (bar windows, `beat // 4`), :213/:258/:281 quantise to 16ths (`*4`). Also amt/copy_check.py:29, amt/bench.py:24 (imports BEATS_PER_BAR from music), amt_fast.py.
* services/_serving/adapters/hum.py:137 and hum-beats/scripts/note_grid.py:75 `DBNDownBeatTrackingProcessor(beats_per_bar=[4], ...)` — the humming beat tracker is only allowed 4-beat bars. hum-beats/hum_beats/generate.py and generate2.py already synthesise 3/4, 6/8, 2/4 (METERS table, write_midi time_signature meta) — training data for a fix.
* services/_serving/adapters/ace-layer.py:229 `bar = 4*60/bpm`, :274 `MIN_WINDOW_BARS*4*60/bpm` (rap repaint windows).
* services/vocals/pipeline/sing.py:158,:243,:337; adlibs.py:74,:136; soulx.py:353-368,:399,:464 (`bars*4` beats, `4*60/bpm` seconds) — the brain sends section bars; the service multiplies by 4.
* services/vocals/pipeline/transcribe.py:141-164 (quantise to 16ths, not bars). pipeline/fx.py SWELL_BEATS (mirrored from song-schema moments, "a bar's first beat").
* services/_serving/adapters/ace-step.py:133-134 forwards an optional `time_signature` param to ACE-Step (the generator itself supports it); apps/models/src/server/routes/vocalGenerations.ts (2 hits, passthrough).
Third-party code under services/ace-step, bs-roformer, demucs, levo2, liveact, soulx-singer, heartmula is vendored and was ignored.

### 9. ../casperaki_engine (sibling; Tracktion/JUCE)  (about 15 matched lines in 8 files; apps/native-engine in this repo is a diverged copy with the same sites)
Tests: none located for the bar math (TesterApp only).
* Source/sequencer/Sequencer.cpp:386 `edit.tempoSequence.insertTempo(...)` — the edit is left at Tracktion's default 4/4: NO time-signature is ever set (no `getTimeSigAt`/`setStringTimeSig` anywhere). For 3/4 and 6/8 set the edit's time signature here (3/4 and 6/8 both = 3 quarter-note beats if Tracktion's BeatPosition (quarter notes) is used; verify, 6/8 may count in dotted beats in the UI only).
* Source/sequencer/Sequencer.cpp:436-440 `BarsAndBeats{segmentBars->size(), 0}` -> `tempoSequence.toBeats(...)`: segment length via Tracktion's bar math, correct automatically once the time signature is set.
* Source/instruments/SequencerUtils.h:339-342 `getChordAtTime`: `while (time >= 4.0)`; :510 callers; :604 `(barIndex*4) + time`; :653 `fmod(timeNote.start, 4.0) == 0.0` (bar-start accent).
* Source/instruments/TonalInstrument.h:73 `segmentBars->size () * 4` (clip end), :122,:137,:183 `(barIndex*4) + noteTime`; callers :105,:132,:154,:165.
* Source/instruments/TransitionPattern.h:66 `barsCount * 4`; TransitionSample.h:64 `/ 8.0` (steps->beats), :82 BarsAndBeats; Loop.h:76 BarsAndBeats of the audio file length (uses the edit time-sig).
* Source/CasperakiEngine.cpp:369 (`fmod(currentRelBeat.inBeats(), 4) * 8` playhead step), :621 `bar*4 + step/8.0` (bar/step -> time; apps/native-engine/Source/CasperakiEngine.cpp:367,:634).
* Source/instruments/Guitar.h:140 (`start * 8` steps per beat; fine).
No JUCE-side time-signature meta or MIDI export exists in SongGen / InstrumentalGenerator / LinuxApp.

## Riskiest spots (ranked)

1. apps/web/wasm/engine/src/Tonal.h:71-75 (`getChordAtTime`) plus Tonal.h:246,:418,:453 and Guitar.h:265-300 (`barIndex * 4`): wrong chord and wrong absolute start for every tonal/strum note after bar 1 if the engine keeps 4; silent (no error), and the same code is duplicated in ../casperaki_engine SequencerUtils.h/TonalInstrument.h.
2. The drum step grid: 32/192 steps a bar baked into packages/arrangement/src/patterns/drums-algo.ts (`offset*32 + item*8`), fill-vocabulary.ts:15, engine-adapter/src/index.ts:2325-2364, and Drums.h:121-127 / Resolver.h:889-894 which THROW for any other value; Drums.h:146-150 velocity accents (`s == 16` mid-bar, `s % 8`) assume 32.
3. Chords stored one per beat with readers that clamp (`chords[min(len-1, floor(beat))]`, ~25 sites) and writers that emit exactly 4 (arrangement/src/chords/index.ts:101,:241; edits/ai-melody-edit.ts:27 `.length(4)`; edits/section-chords.ts:34-37 "1, 2 or beatsPerBar chords" divisibility rule; brain aiSong/aceScore.ts:343): a 4-chord bar read as 3/4 plays the wrong chords and gives no error.
4. The ~40 private `BEATS_PER_BAR = 4` copies (16 in arrangement, 6 in song-schema, 9 in brain, 6 in web, 1 in amt.py) plus raw `* 4` that never name the constant (song-schema vocal-fx.ts:185, vocal-fx-moments.ts:560, arrangement edits/vocal-piano.ts:191-246, edits/adlibs.ts:74-194, vocals/hook-text.ts:100-226, brain hum/fit.ts, web ClipDetail/TabStrip/StrumChart/Transport.tsx:139): easy to miss one; grep gate `BEATS_PER_BAR|\* 4\b|% 4\b` in CI is advisable. LINE_BEATS = 8 (2-bar lines, five copies) turns into 6 beats and also feeds the catchy-melody cost model.
5. Seconds-per-bar math duplicated outside any helper: engine-adapter index.ts:1411, signal-processors.ts:103,:140, transitions.ts:560-561, brain dawExportService.ts:203, loudnessCheck.ts:94, patterns.ts:304, enginePreview.ts:136 (`/240`), Python `4*60/bpm` in vocals/ace-layer/soulx, web TimelineView.tsx:412 and ExportDialog.tsx:97: every transition/section boundary, stem region, loudness window, loop trimming (Mixer.h:1107 whole-bar loops) is off by a beat per bar if one is missed.
Also notable: export metadata (rpp.ts:37 `TEMPO bpm 4 4`, web export/midi.ts:56 `[4,4]`, README text), the AI score reader aceScore.ts (rejects non-4/4 and 2/4), the humming tracker pinned to `beats_per_bar=[4]`, and notation.ts/metronome.ts which only accept meter 3|4 (6/8 as a notation/engraving meter is unsupported; with the design's quarter-note beat, 6/8 notation needs `M:6/8`, beaming and 2 dotted-quarter pulses, which is a separate concern from the 3-beat bar length).

## Appendix: machine-generated match lists (same regex as the counts; comments and tests excluded)

### packages/song-schema/src
```
packages/song-schema/src/line-takes.ts:11:const BEATS_PER_BAR = 4;
packages/song-schema/src/line-takes.ts:109:    beats += next.bars.length * BEATS_PER_BAR;
packages/song-schema/src/line-takes.ts:218:  const sectionBeats = song.songStructure.find((x) => x.name === segment)!.bars.length * BEATS_PER_BAR;
packages/song-schema/src/pickup.ts:9:const BEATS_PER_BAR = 4;
packages/song-schema/src/pickup.ts:15:  const bar = Math.max(0, Math.floor(start / BEATS_PER_BAR + EPS));
packages/song-schema/src/pickup.ts:16:  return { bar, beat: Math.round((start - bar * BEATS_PER_BAR) * 1e6) / 1e6 };
packages/song-schema/src/sung-lines.ts:22:const BEATS_PER_BAR = 4;
packages/song-schema/src/sung-lines.ts:94:        if (e.type === 'vocalNote') out.push({ start: barIndex * BEATS_PER_BAR + Number.parseFloat(key), key, barIndex, e });
packages/song-schema/src/vocal-fx.ts:185:    beats += s.bars.length * 4;
packages/song-schema/src/sung-ends.ts:27:const BEATS_PER_BAR = 4;
packages/song-schema/src/sung-ends.ts:37:  const span = LINE_BARS * BEATS_PER_BAR;
packages/song-schema/src/sung-ends.ts:39:  const blockOf = notes.map((n) => Math.max(0, Math.floor(Math.floor(n.start / BEATS_PER_BAR + EPS) / LINE_BARS)));
packages/song-schema/src/vocal-fx-moments.ts:71:const BEATS_PER_BAR = 4;
packages/song-schema/src/vocal-fx-moments.ts:243:      beats += next.bars.length * BEATS_PER_BAR;
packages/song-schema/src/vocal-fx-moments.ts:251:    const sectionBeats = section.bars.length * BEATS_PER_BAR;
packages/song-schema/src/lyric-lines.ts:15:const BEATS_PER_BAR = 4;
packages/song-schema/src/lyric-lines.ts:76:        start: barIndex * BEATS_PER_BAR + n.beat,
packages/song-schema/src/lyric-lines.ts:112:  const span = LINE_BARS * BEATS_PER_BAR;
```

### packages/music-theory/src
```
packages/music-theory/src/time.ts:10:const BEATS_PER_BAR = 4; // brain only supports 4/4 today; the engine ditto
packages/music-theory/src/time.ts:13:  return BEATS_PER_BAR;
packages/music-theory/src/time.ts:35:  return bars * BEATS_PER_BAR;
packages/music-theory/src/time.ts:41:  return (bars * BEATS_PER_BAR * 60) / bpm;
```

### packages/song-edit/src
```
packages/song-edit/src/index.ts:329:  const startSec = song.songStructure.slice(0, idx).reduce((n, s) => n + s.bars.length * 4, 0) * secPerBeat;
packages/song-edit/src/index.ts:330:  const endSec = startSec + song.songStructure[idx]!.bars.length * 4 * secPerBeat;
packages/song-edit/src/index.ts:366:const STEPS_PER_BAR = 32;
packages/song-edit/src/index.ts:374:  if (!Number.isInteger(step) || step < 0 || step >= STEPS_PER_BAR) throw new Error(`drum step ${step} is outside 0..31`);
```

### packages/arrangement/src
```
packages/arrangement/src/arrangement-polish/sidechain-pump.ts:15:const BEATS_PER_BAR = 4;
packages/arrangement/src/arrangement-polish/sidechain-pump.ts:40:  for (let beat = 0; beat < bars * BEATS_PER_BAR; beat++) {
packages/arrangement/src/arrangement-polish/sidechain-pump.ts:103:    const beats = segment.bars.length * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/sidechain-pump.ts:127:  const beats = bars * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/string-accents.ts:48:  if (chords.length === 0) throw new Error(`string accents: ${segment}'s "${lane}" has a bar with no chord to stab`);
packages/arrangement/src/arrangement-polish/string-accents.ts:53:    const voicing = ([...chords].reverse().find(([b]) => b <= beat) ?? chords[0]!)[1].filter((e) => e.distanceFromMiddleC! > LOWEST_VOI
packages/arrangement/src/arrangement-polish/techno-lines.ts:82:  const symbol = chords?.[Math.min(chords.length - 1, Math.floor(beat))];
packages/arrangement/src/arrangement-polish/techno-lines.ts:105:      const beat = (s.at - inFigure) / 4;
packages/arrangement/src/arrangement-polish/techno-lines.ts:106:      note(out, beat, pitchOf(s, chordAt(segment, b, beat)), (s.len / 4) * 0.9);
packages/arrangement/src/arrangement-polish/brass-writer/index.ts:21:import { BEATS_PER_BAR } from './breaths.js';
packages/arrangement/src/arrangement-polish/brass-writer/index.ts:206:    const beats = segment.bars.length * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-writer/latin-accents.ts:8:import { BEATS_PER_BAR } from './breaths.js';
packages/arrangement/src/arrangement-polish/brass-writer/latin-accents.ts:12:export const CYCLE_BEATS = 2 * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-writer/latin-accents.ts:39:      const at = b * BEATS_PER_BAR + parseBarBeat(key);
packages/arrangement/src/arrangement-polish/brass-writer/latin-accents.ts:55:      if ((evs ?? []).some((e) => e.type === 'note' && ACCENT_NOTES.has(Number((e as { note: unknown }).note)))) out.add(b 
packages/arrangement/src/patterns/bass-bank.ts:197:const BEATS_PER_BAR_LEGACY = 4;
packages/arrangement/src/patterns/bass-bank.ts:209:  return Math.max(1, Math.ceil(lastBeatEnd / BEATS_PER_BAR_LEGACY));
packages/arrangement/src/patterns/bass-bank.ts:287:export const BASS_BEATS_PER_LEGACY_BAR = BEATS_PER_BAR_LEGACY;
packages/arrangement/src/arrangement-polish/chorus-stop.ts:14:const BEATS_PER_BAR = 4;
packages/arrangement/src/arrangement-polish/chorus-stop.ts:27:  const stopAt = stopBar * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/chorus-stop.ts:33:      const start = b * BEATS_PER_BAR + beat;
packages/arrangement/src/arrangement-polish/club-lines.ts:53:      const symbol = bar.chords[Math.min(bar.chords.length - 1, Math.floor(beat))];
packages/arrangement/src/arrangement-polish/club-lines.ts:69:      const beat = step / 4;
packages/arrangement/src/arrangement-polish/club-lines.ts:70:      const symbol = bar.chords[Math.min(bar.chords.length - 1, Math.floor(beat))];
packages/arrangement/src/arrangement-polish/follow-melody.ts:305:      const slideInto = (b: number) => (b + 1) % PHRASE_BARS === 0 && chords[b + 1] !== undefined && chords[b]?.[chords[b]!.length - 1]
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:15:const SLOTS_PER_BAR = 32;
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:32:    return (this.lanes[name] ??= Array.from({ length: SLOTS_PER_BAR }, () => '-'));
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:38:    for (let s = from; s < SLOTS_PER_BAR; s++) if (l[s] !== 'x') l[s] = '0';
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:42:    if (slot < this.start || slot >= SLOTS_PER_BAR) throw new Error(`fill: hit at slot ${slot} outside the window ${this.start}..31`);
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:90:  const len = SLOTS_PER_BAR - start;
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:97:  const edges = [start, start + Math.floor(len / 2), start + Math.floor((len * 3) / 4), SLOTS_PER_BAR];
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:108:  const cells = (SLOTS_PER_BAR - start) / step;
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:117:  if (hits === 0) for (const l of lanes) grid.hit(l, SLOTS_PER_BAR - step);
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:126:  for (let i = 0; s < SLOTS_PER_BAR; i++) {
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:137:  if (pickup) grid.hit(pickup, SLOTS_PER_BAR - SIXTEENTH);
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:142:  const lastBeat = Math.max(start, SLOTS_PER_BAR - SLOTS_PER_BEAT);
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:145:  grid.hit('hiHatOpen', SLOTS_PER_BAR - SLOTS_PER_BEAT / 2);
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:147:  if (rng.next() < 0.6) for (const l of backbeatLanes(rng, family)) grid.hit(l, SLOTS_PER_BAR - SIXTEENTH);
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:152:  const from = Math.max(start, SLOTS_PER_BAR - SLOTS_PER_BEAT * rng.pick([1, 1, 2]));
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:154:  for (let s = from, i = 0; s < SLOTS_PER_BAR; s += SIXTEENTH, i++) if (motif[i % motif.length] === 1) grid.hit('bassDrum1', s);
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:155:  if (rng.next() < 0.5) for (const l of backbeatLanes(rng, family)) grid.hit(l, SLOTS_PER_BAR - SLOTS_PER_BEAT / 2);
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:167:  for (let s = start, i = 0; s < SLOTS_PER_BAR; s += step, i++) grid.hit(i % 2 === 0 ? a : b, s);
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:178:  for (let s = start; s < SLOTS_PER_BAR; s += step) slots.push(s);
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:189:  for (let s = start; s + 1 < SLOTS_PER_BAR; s += every) {
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:200:  for (let s = start; s < SLOTS_PER_BAR; s += SIXTEENTH * 3) for (const l of lanes) grid.hit(l, s);
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:211:  grid.hit('snareDrum2', start + rng.pick([2, 2, 2, 6].filter((d) => start + d < SLOTS_PER_BAR)));
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:231:    const half = start + (SLOTS_PER_BAR - start) / 2;
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:333:      const start = SLOTS_PER_BAR - beats * SLOTS_PER_BEAT;
packages/arrangement/src/arrangement-polish/fill-vocabulary.ts:354:  const start = SLOTS_PER_BAR - beats * SLOTS_PER_BEAT;
packages/arrangement/src/arrangement-polish/drop.ts:18:const BEATS_PER_BAR = 4;
packages/arrangement/src/arrangement-polish/drop.ts:45:  const stopAt = bars.length * BEATS_PER_BAR - beats;
packages/arrangement/src/arrangement-polish/drop.ts:50:      const start = b * BEATS_PER_BAR + beat;
packages/arrangement/src/arrangement-polish/drop.ts:77:  const beats = bars * BEATS_PER_BAR;
packages/arrangement/src/patterns/keys-bank.ts:213:            bar: Math.floor(absHit / 4),
packages/arrangement/src/patterns/keys-bank.ts:214:            beat: absHit % 4,
packages/arrangement/src/patterns/keys-bank.ts:316:const BEATS_PER_BAR_LEGACY = 4;
packages/arrangement/src/patterns/keys-bank.ts:453:export const KEYS_BEATS_PER_LEGACY_BAR = BEATS_PER_BAR_LEGACY;
packages/arrangement/src/vocals/index.ts:225:  const end = tuneBars * 4;
packages/arrangement/src/vocals/index.ts:232:  const sorted = [...body, ...pickups].sort((a, b) => a.barIndex * 4 + a.beat - (b.barIndex * 4 + b.beat));
packages/arrangement/src/vocals/index.ts:235:    const room = next ? next.barIndex * 4 + next.beat - (n.barIndex * 4 + n.beat) : Infinity;
packages/arrangement/src/vocals/index.ts:241:    const chord = chords[Math.min(chords.length - 1, Math.floor(Math.max(0, laid[i]!.beat)))];
packages/arrangement/src/vocals/index.ts:247:  const sameChord = (i: number) => chordAt(i) === chosenOver((laid[i]!.barIndex * 4 + laid[i]!.beat) % (melody.bars * 4));
packages/arrangement/src/vocals/index.ts:275:    const symbol = bar.chords[0];
packages/arrangement/src/vocals/index.ts:299:    const chord = chords?.[Math.min(chords.length - 1, Math.floor(ev.beat))];
packages/arrangement/src/arrangement-polish/brass-answers.ts:34:const BEATS_PER_BAR = 4;
packages/arrangement/src/arrangement-polish/brass-answers.ts:62:        const start = b * BEATS_PER_BAR + parseBarBeat(key);
packages/arrangement/src/arrangement-polish/brass-answers.ts:81:  const end = bars * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-answers.ts:119:  const beat = answer.at % BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-answers.ts:137:    const hits = hitsNear(pattern, Math.floor(answer.at / BEATS_PER_BAR));
packages/arrangement/src/arrangement-polish/brass-answers.ts:140:      const b = Math.floor(at / BEATS_PER_BAR);
packages/arrangement/src/arrangement-polish/brass-answers.ts:141:      const beat = at - b * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-answers.ts:142:      const barChords = chords[b];
packages/arrangement/src/arrangement-polish/overrides.ts:570:      const bar = i * 2 + Math.floor(hit / 4);
packages/arrangement/src/arrangement-polish/overrides.ts:572:      const beat = hit % 4;
packages/arrangement/src/arrangement-polish/brass-writer/breaths.ts:10:export const BEATS_PER_BAR = 4;
packages/arrangement/src/arrangement-polish/brass-writer/breaths.ts:61:      .map(([key, evs]) => ({ at: b * BEATS_PER_BAR + parseBarBeat(key), duration: Math.max(...(evs ?? []).map((e) => e.duration 
packages/arrangement/src/arrangement-polish/brass-writer/breaths.ts:71:  const end = bars * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-writer/breaths.ts:84:    const bar = Math.floor(at / BEATS_PER_BAR);
packages/arrangement/src/arrangement-polish/brass-writer/breaths.ts:85:    const nextBarStart = (bar + 1) * BEATS_PER_BAR;
packages/arrangement/src/edits/lead-melody-copy.ts:13:const BEATS_PER_BAR = 4;
packages/arrangement/src/edits/lead-melody-copy.ts:70:  const beatsOf = (name: string) => structure.find((s) => s.name === name)!.bars.length * BEATS_PER_BAR;
packages/arrangement/src/edits/lead-melody-copy.ts:77:    const pattern = m.bars * BEATS_PER_BAR;
packages/arrangement/src/patterns/drums-bank.ts:253:const BEATS_PER_BAR_LEGACY = 4;
packages/arrangement/src/patterns/drums-bank.ts:264:  const slots = Math.max(32, Math.ceil(lastSlot / 32) * 32);
packages/arrangement/src/patterns/drums-bank.ts:265:  return Math.max(1, slots / 32);
packages/arrangement/src/patterns/drums-bank.ts:389:export const BEATS_PER_LEGACY_BAR = BEATS_PER_BAR_LEGACY;
packages/arrangement/src/arrangement-polish/thin-sections.ts:72:const BEATS_PER_BAR = 4;
packages/arrangement/src/arrangement-polish/thin-sections.ts:105:    const next = onsets[i + 1]?.beat ?? BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/thin-sections.ts:108:      const end = typeof ev.duration === 'number' ? Math.min(BEATS_PER_BAR, beat + ev.duration) : next;
packages/arrangement/src/arrangement-polish/thin-sections.ts:145:    const points = [0, ...[...onsets].sort((x, y) => x - y), BEATS_PER_BAR];
packages/arrangement/src/arrangement-polish/thin-sections.ts:157:    for (let beat = 0; beat < BEATS_PER_BAR; beat++) {
packages/arrangement/src/arrangement-polish/clashes.ts:55:const BEATS_PER_BAR = 4;
packages/arrangement/src/arrangement-polish/clashes.ts:120:    const nextBeat = kept[i + 1]?.beat ?? BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/clashes.ts:124:      return { ...e, duration: Math.min(BEATS_PER_BAR - x.beat, Math.max(ev.duration, nextBeat - x.beat)) } as typeof e;
packages/arrangement/src/arrangement-polish/brass-writer/write.ts:11:import { BEATS_PER_BAR, breaths } from './breaths.js';
packages/arrangement/src/arrangement-polish/brass-writer/write.ts:51:  const end = bars * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-writer/write.ts:75:  const length = sourceBars * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-writer/write.ts:76:  const end = bars * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-writer/write.ts:80:    Object.entries(bar.notes).flatMap(([key, evs]) => (evs ?? []).map((e) => [b * BEATS_PER_BAR + parseBarBeat(key), b * BEATS_PER_
packages/arrangement/src/vocals/catchy/cost.ts:9:import { LINE_BEATS, lineEndings, measureMelody, measureRhythm, NOTE_KINDS, noteKind, type ChordShape, type Measure, type MelodyNote, type NoteKind } f
packages/arrangement/src/vocals/catchy/cost.ts:116:  cost += (c.wordFit ?? 0) / Math.ceil((c.bars * 4) / LINE_BEATS) + REPAIRED * c.repairedShare;
packages/arrangement/src/patterns/piano-bank.ts:395:      const bar = Math.floor(absBeat / 4);
packages/arrangement/src/patterns/piano-bank.ts:396:      const beat = absBeat % 4;
packages/arrangement/src/patterns/piano-bank.ts:428:        const bar = Math.floor(absBeat / 4);
packages/arrangement/src/patterns/piano-bank.ts:429:        const beat = absBeat % 4;
packages/arrangement/src/arrangement-polish/brass-writer/figures.ts:18:import { BEATS_PER_BAR } from './breaths.js';
packages/arrangement/src/arrangement-polish/brass-writer/figures.ts:48:const SWELL = BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-writer/figures.ts:130:    const b = Math.floor(p.at / BEATS_PER_BAR + 1e-9);
packages/arrangement/src/arrangement-polish/brass-writer/figures.ts:131:    const beat = p.at - b * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-writer/figures.ts:132:    const barChords = chords[b];
packages/arrangement/src/vocals/backing.ts:276:  if (chords.length === 0) return undefined;
packages/arrangement/src/vocals/backing.ts:277:  const idx = Math.max(0, Math.min(chords.length - 1, Math.floor(beat)));
packages/arrangement/src/vocals/backing.ts:278:  return chords[idx];
packages/arrangement/src/arrangement-polish/edm-builds.ts:37:  readonly stepsPerBar?: 192;
packages/arrangement/src/arrangement-polish/edm-builds.ts:65:const BEATS_PER_BAR = 4;
packages/arrangement/src/arrangement-polish/edm-builds.ts:120:  const spb = triplets ? 192 : 32;
packages/arrangement/src/arrangement-polish/edm-builds.ts:121:  const perBeat = spb / BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/edm-builds.ts:122:  const rollBeats = rollBars * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/edm-builds.ts:139:    if (channels === 'double') pattern['snareDrum2'] = grid(steps.filter((s) => s >= (rollBeats * 3 * perBeat) / 4));
packages/arrangement/src/arrangement-polish/edm-builds.ts:141:  return { pattern, lengthInBars, ...(spb === 192 ? { stepsPerBar: 192 as const } : {}), rise: riseOf(rng, build.index, build.last, build.
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:8:import { BEATS_PER_BAR, PERIOD_BARS, PHRASE_BARS, phrasePlace, type Breath, type LineNote } from './breaths.js';
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:135:  return notes.filter((n) => n === last || n.duration >= 1 - 1e-9 || [0, 2].some((beat) => Math.abs((n.at % BEATS_PER_BAR) - beat
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:140:  `${keyNotes(b.lineNotes).map((k) => `${k - b.lastNoteStart}@${k % BEATS_PER_BAR}`).join(',')}|${b.lineEnd - b.lastNoteStart}`;
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:154:  const backbeat = (t: number) => [1, 3].some((beat) => Math.abs((t % BEATS_PER_BAR) - beat) < 1e-9);
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:212:      if (b.gap >= BEATS_PER_BAR && fits(b.room, 1) && rng.next() < 0.5) return [{ kind: 'run', at: b.at, room: b.room }];
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:221:          ? shortAnswer(undefined, bar * BEATS_PER_BAR, BEATS_PER_BAR, Math.floor(bar / PHRASE_BARS), bar % PHRASE_BARS, Math.flo
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:222:          : end(bar * BEATS_PER_BAR, BEATS_PER_BAR, rng),
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:257:    const bar = Math.floor(at / BEATS_PER_BAR);
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:258:    const lastInBar = Math.floor((onsets[i + 1] ?? Infinity) / BEATS_PER_BAR) !== bar;
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:319:      const end = ctx.bars * BEATS_PER_BAR;
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:347:const phraseEnds = (bars: number) => Array.from({ length: bars }, (_, b) => b).filter((b) => phrasePlace(b, bars) === 'end').map(
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:362:      ({ bars }) => phraseEnds(bars).map((at) => ({ kind: 'swell', at, room: BEATS_PER_BAR }) as Figure),
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:368:      ({ bars, rng }) => phraseEnds(bars).filter(() => rng.next() < 0.6).map((at) => ({ kind: 'shortStab', at, room: BEATS_PER_BA
packages/arrangement/src/arrangement-polish/brass-writer/styles.ts:375:      ({ bars }) => phraseEnds(bars).map((at) => ({ kind: 'slide', at, room: BEATS_PER_BAR }) as Figure),
packages/arrangement/src/patterns/synths.ts:224:  const symbol = segment.bars[0]!.chords[0];
packages/arrangement/src/patterns/synths.ts:526:    const barIdx = Math.floor(item / 4);
packages/arrangement/src/patterns/drums-authored.ts:118:    const o = bar * 4;
packages/arrangement/src/patterns/drums-authored.ts:154:    const o = bar * 4;
packages/arrangement/src/patterns/drums-authored.ts:206:    const o = bar * 4;
packages/arrangement/src/patterns/drums-authored.ts:224:    const o = bar * 4;
packages/arrangement/src/patterns/drums-authored.ts:242:    const o = bar * 4;
packages/arrangement/src/patterns/drums-authored.ts:284:    const o = bar * 4;
packages/arrangement/src/patterns/drums-authored.ts:299:      const o = bar * 4 + beat;
packages/arrangement/src/patterns/drums-authored.ts:342:    const o = bar * 4;
packages/arrangement/src/patterns/drums-authored.ts:382:    const o = bar * 4;
packages/arrangement/src/patterns/drums-authored.ts:405:    const o = bar * 4;
packages/arrangement/src/patterns/drums-authored.ts:421:    const o = bar * 4;
packages/arrangement/src/arrangement-polish/fills.ts:69:        throw new Error(`params.${SECTION_FILLS_PARAM}.${section}.${slot}.grids: lane -> 32 cells of x, 0 or - expected`);
packages/arrangement/src/arrangement-polish/fills.ts:92:const SLOTS_PER_BAR = 32;
packages/arrangement/src/arrangement-polish/fills.ts:397:  const base = lanes[lane] ?? '-'.repeat(SLOTS_PER_BAR);
packages/arrangement/src/patterns/drums.ts:33:import { selectDrumBlueprint, selectPreviewDrumBlueprint, BEATS_PER_LEGACY_BAR } from './drums-bank.js';
packages/arrangement/src/patterns/drums.ts:112:      if (position >= selection.blueprintBars * BEATS_PER_LEGACY_BAR) continue;
packages/arrangement/src/patterns/drums.ts:114:      const blueprintBar = Math.floor(at / BEATS_PER_LEGACY_BAR);
packages/arrangement/src/patterns/drums.ts:115:      const beat = at - blueprintBar * BEATS_PER_LEGACY_BAR;
packages/arrangement/src/patterns/orchestral-bank.ts:328:    const bar = Math.floor(absHit / 4);
packages/arrangement/src/patterns/orchestral-bank.ts:329:    const beat = absHit % 4;
packages/arrangement/src/patterns/answering-lines.ts:21:const BEATS_PER_BAR = 4;
packages/arrangement/src/patterns/answering-lines.ts:56:    at += s.bars.length * BEATS_PER_BAR;
packages/arrangement/src/patterns/answering-lines.ts:67:            const from = start + b * BEATS_PER_BAR + Number.parseFloat(key);
packages/arrangement/src/patterns/answering-lines.ts:78:    const end = start + s.bars.length * BEATS_PER_BAR;
packages/arrangement/src/patterns/answering-lines.ts:110:  const b = Math.floor(beat / BEATS_PER_BAR);
packages/arrangement/src/patterns/answering-lines.ts:112:  if (!chords || chords.length === 0) throw new Error(`answering lines: ${segment.name} bar ${b + 1} has no chord`);
packages/arrangement/src/patterns/answering-lines.ts:113:  return chords[Math.min(chords.length - 1, Math.floor(beat - b * BEATS_PER_BAR))]!;
packages/arrangement/src/patterns/answering-lines.ts:152:    const b = Math.floor(beat / BEATS_PER_BAR);
packages/arrangement/src/patterns/answering-lines.ts:153:    addNoteEvent(bars[b]!, beat - b * BEATS_PER_BAR, {
packages/arrangement/src/patterns/answering-lines.ts:166:const SPARSE_UNSUNG_EVERY = 2 * BEATS_PER_BAR;
packages/arrangement/src/patterns/answering-lines.ts:179:  const length = segment.bars.length * BEATS_PER_BAR;
packages/arrangement/src/vocals/scaffolding.ts:126:      const currentNoteHit = barIndex * 4 + beat;
packages/arrangement/src/vocals/scaffolding.ts:144:    if ((barIndex + 1) % 4 === 0) {
packages/arrangement/src/edits/lead-pitch.ts:21:const BEATS_PER_BAR = 4;
packages/arrangement/src/edits/lead-pitch.ts:86:  const at = start % (melody.bars * BEATS_PER_BAR);
packages/arrangement/src/edits/lead-pitch.ts:95:    const there = start % (m.bars * BEATS_PER_BAR);
packages/arrangement/src/edits/lead-pitch.ts:141:  const sectionBeats = working.songStructure.find((s) => s.name === section)!.bars.length * BEATS_PER_BAR;
packages/arrangement/src/edits/lead-pitch.ts:155:  const pattern = melody.bars * BEATS_PER_BAR;
packages/arrangement/src/edits/lead-pitch.ts:218:  const sectionBeats = working.songStructure.find((s) => s.name === section)!.bars.length * BEATS_PER_BAR;
packages/arrangement/src/edits/lead-pitch.ts:234:  const pattern = melody.bars * BEATS_PER_BAR;
packages/arrangement/src/edits/lead-pitch.ts:246:        const k = m.notes.findIndex((n) => Math.abs(n.start - (was.start % (m.bars * BEATS_PER_BAR))) < EPS);
packages/arrangement/src/edits/lead-pitch.ts:281:  const sectionBeats = working.songStructure.find((s) => s.name === section)!.bars.length * BEATS_PER_BAR;
packages/arrangement/src/edits/lead-pitch.ts:312:  const pattern = melody.bars * BEATS_PER_BAR;
packages/arrangement/src/edits/lead-pitch.ts:359:    if (added !== undefined) for (let t = added; t < sectionBars.length * BEATS_PER_BAR - EPS; t += pattern) marks.push(t);
packages/arrangement/src/patterns/bass-generators.ts:275:const CENTERED_BEATS_PER_BAR = 4;
packages/arrangement/src/patterns/bass-generators.ts:320:    const bar = Math.floor(absHit / CENTERED_BEATS_PER_BAR);
packages/arrangement/src/patterns/bass-generators.ts:321:    const beat = absHit % CENTERED_BEATS_PER_BAR;
packages/arrangement/src/patterns/bass-generators.ts:332:  const patternBars = Math.max(1, Math.ceil(lastBeatEnd / CENTERED_BEATS_PER_BAR));
packages/arrangement/src/patterns/bass-generators.ts:351:const HIPHOP_SLOTS_PER_BAR = 32; // legacy 64-step grid over 2 bars
packages/arrangement/src/patterns/bass-generators.ts:353:const HIPHOP_TOTAL_SLOTS = HIPHOP_SLOTS_PER_BAR * 2;
packages/arrangement/src/patterns/bass-generators.ts:370:      slots.add(bar * HIPHOP_SLOTS_PER_BAR + Math.round(beat * HIPHOP_SLOTS_PER_BEAT));
packages/arrangement/src/patterns/bass-fit.ts:13:import { authoredBassStylesFor, BASS_BEATS_PER_LEGACY_BAR, chordRelativeSelection, type BassHit } from './bass-bank.js';
packages/arrangement/src/patterns/bass-fit.ts:46:      : sel.events.map((e) => e.bar * BASS_BEATS_PER_LEGACY_BAR + e.beat);
packages/arrangement/src/patterns/bass-fit.ts:47:  const cycle = sel.patternBars * BASS_BEATS_PER_LEGACY_BAR;
packages/arrangement/src/patterns/bass-fit.ts:68:    const clashes = onsets.filter((o) => o % BASS_BEATS_PER_LEGACY_BAR !== 0 && kickSet.has(o)).length;
packages/arrangement/src/patterns/bass-fit.ts:72:  const clashes = onsets.filter((o) => o % BASS_BEATS_PER_LEGACY_BAR !== 0 && kickSet.has(o)).length;
packages/arrangement/src/patterns/chord-tones.ts:34:const BEATS_PER_BAR = 4;
packages/arrangement/src/patterns/chord-tones.ts:55:      if (beat >= p.bars * BEATS_PER_BAR) ctx.addIssue({ code: 'custom', path: ['notes', i], message: `beat ${beat} is past the pattern's ${p.bars} 
packages/arrangement/src/patterns/chord-tones.ts:84:      if (beat >= p.bars * BEATS_PER_BAR) ctx.addIssue({ code: 'custom', path: ['hits', i], message: `beat ${beat} is past the pattern's ${p.bars} b
packages/arrangement/src/patterns/chord-tones.ts:87:      if (beat >= p.bars * BEATS_PER_BAR) ctx.addIssue({ code: 'custom', path: ['fx', i], message: `beat ${beat} is past the pattern's ${p.bars} bar
packages/arrangement/src/patterns/chord-tones.ts:118:      if (beat >= p.bars * BEATS_PER_BAR) ctx.addIssue({ code: 'custom', path: [field, i], message: `beat ${beat} is past the pattern's ${p.bars} b
packages/arrangement/src/patterns/chord-tones.ts:219:    const symbol = chords[Math.min(chords.length - 1, Math.floor(beat))];
packages/arrangement/src/patterns/chord-tones.ts:228:        if (Math.floor(at / BEATS_PER_BAR) !== patternBar) continue;
packages/arrangement/src/patterns/chord-tones.ts:229:        const beat = at - patternBar * BEATS_PER_BAR;
packages/arrangement/src/patterns/chord-tones.ts:236:          if (Math.floor(at / BEATS_PER_BAR) !== patternBar) continue;
packages/arrangement/src/patterns/chord-tones.ts:237:          const beat = at - patternBar * BEATS_PER_BAR;
packages/arrangement/src/patterns/chord-tones.ts:243:        if (Math.floor(at / BEATS_PER_BAR) !== patternBar) continue;
packages/arrangement/src/patterns/chord-tones.ts:244:        const beat = at - patternBar * BEATS_PER_BAR;
packages/arrangement/src/patterns/chord-tones.ts:261:        if (Math.floor(at / BEATS_PER_BAR) !== patternBar) continue;
packages/arrangement/src/patterns/chord-tones.ts:262:        const beat = at - patternBar * BEATS_PER_BAR;
packages/arrangement/src/chords/index.ts:179:        if (!Array.isArray(chords) || chords.length === 0) throw new Error(`params.chords.${segment.name}[${i}]: a list of chord symbols expected`);
packages/arrangement/src/chords/index.ts:241:      return Array.from({ length: 4 }, (_, beat) => numerals[Math.floor((beat * numerals.length) / 4)]!);
packages/arrangement/src/chords/index.ts:271:  let normalized = Math.floor(lengthInBars / 4) * 4;
packages/arrangement/src/hum/user-chorus.ts:64:    const symbol = chorus.chords[Math.floor(beat / (4 / USER_CHORUS_CHORDS_PER_BAR))]!;
packages/arrangement/src/hum/user-chorus.ts:65:    chords[beatKey(beat)] = { chord: transposeChordSymbol(symbol, -keyOffset) };
packages/arrangement/src/patterns/bass.ts:28:import { authoredBassStylesFor, BASS_BEATS_PER_LEGACY_BAR, chordRelativeSelection, selectBassPattern } from './bass-bank.js';
packages/arrangement/src/patterns/bass.ts:193:    const patternBar = Math.floor(position / BASS_BEATS_PER_LEGACY_BAR);
packages/arrangement/src/patterns/bass.ts:194:    const beat = position - patternBar * BASS_BEATS_PER_LEGACY_BAR;
packages/arrangement/src/patterns/bass.ts:195:    if (beat < 0 || beat >= BASS_BEATS_PER_LEGACY_BAR) continue;
packages/arrangement/src/patterns/bass.ts:248:    const chord = segment.bars[barIdx]!.chords[0];
packages/arrangement/src/patterns/bass.ts:256:    addNoteEvent(bars[i]!, PUSH_AT, { type: 'note', note: rootOf(i + 1), duration: BASS_BEATS_PER_LEGACY_BAR - PUSH_AT + PUSHED_HOLD_PAST_DOWNBEAT });
packages/arrangement/src/edits/vocal-piano.ts:191:    const bar = Math.floor(n.start / 4 + 1e-9);
packages/arrangement/src/edits/vocal-piano.ts:193:    const beat = Math.round((n.start - bar * 4) * 1e6) / 1e6;
packages/arrangement/src/edits/vocal-piano.ts:246:  const bars = Math.ceil(end / 4 - 1e-9);
packages/arrangement/src/hum/chord-fit.ts:14:export const SLOTS_PER_BAR = 2;
packages/arrangement/src/hum/chord-fit.ts:15:export const SLOT_BEATS = 4 / SLOTS_PER_BAR;
packages/arrangement/src/hum/chord-fit.ts:16:export const SLOTS = BARS * SLOTS_PER_BAR;
packages/arrangement/src/hum/chord-fit.ts:79:  const pos = cur.beat % 4;
packages/arrangement/src/hum/chord-fit.ts:91:  const melSlots = melodyBars * SLOTS_PER_BAR;
packages/arrangement/src/hum/chord-fit.ts:156:      (s % SLOTS_PER_BAR === 0 ? across : within)[p]![i]! += weight;
packages/arrangement/src/hum/chord-fit.ts:173:  for (let s = 1; s < ix.length; s++) lp += (s % SLOTS_PER_BAR === 0 ? prior.across : prior.within)[ix[s - 1]!]![ix[s]!]!;
packages/arrangement/src/hum/chord-fit.ts:195:    const T = s % SLOTS_PER_BAR === 0 ? prior.across : prior.within;
packages/arrangement/src/vocals/sung-melody.ts:21:const BEATS_PER_BAR = 4;
packages/arrangement/src/vocals/sung-melody.ts:31:    const sectionBeats = segment.bars.length * BEATS_PER_BAR;
packages/arrangement/src/vocals/sung-melody.ts:110:        out.push({ start: barIndex * BEATS_PER_BAR + Number.parseFloat(key), duration: ev.duration, midi: MidiNoteSchema.parse(ev.note), word: ev.ful
packages/arrangement/src/edits/empty-song.ts:13:const BEATS_PER_BAR = 4;
packages/arrangement/src/edits/empty-song.ts:35:  const secPerBar = (BEATS_PER_BAR * 60) / song.bpm;
packages/arrangement/src/vocals/recut.ts:44:const BEATS_PER_BAR = 4;
packages/arrangement/src/vocals/recut.ts:47:const LINE_STEPS = LINE_BARS * BEATS_PER_BAR * Q;
packages/arrangement/src/vocals/recut.ts:217:  const from = rhythm.properties.start * BEATS_PER_BAR;
packages/arrangement/src/vocals/recut.ts:218:  const length = (rhythm.properties.end - rhythm.properties.start) * BEATS_PER_BAR;
packages/arrangement/src/vocals/recut.ts:227:  for (let at = 0; at < bars * BEATS_PER_BAR; at += length) {
packages/arrangement/src/vocals/recut.ts:230:      if (beat >= bars * BEATS_PER_BAR) break;
packages/arrangement/src/vocals/recut.ts:243:const barOf = (step: number) => Math.floor(step / (BEATS_PER_BAR * Q));
packages/arrangement/src/vocals/recut.ts:246:  heardStress((n.s % (BEATS_PER_BAR * Q)) / Q, n.d / Q, pd === undefined ? undefined : pd / Q, nd === undefined ? undefined : nd / Q);
packages/arrangement/src/vocals/recut.ts:286:  const inBar = n.s % (BEATS_PER_BAR * Q);
packages/arrangement/src/vocals/recut.ts:377:  const cell = (s: number, d: number) => schlager !== undefined && termOn('songCells') && schlager.cellNotes.has(`${s % (BEATS_PER_BAR * Q)}:${d}`);
packages/arrangement/src/vocals/recut.ts:520:        const bond = phrasing && !echoLine && was?.linkAfter && !was.phraseEnd ? WORD_BOND * wordBondCost(was.linkAfter, (s - st.last!.s) / Q, (((s % (BEAT
packages/arrangement/src/vocals/recut.ts:611:    const room = Math.min((next ? next.s : bars * BEATS_PER_BAR * Q) - LEGATO_GAP, lineLimits[line]!) - n.s;
packages/arrangement/src/vocals/recut.ts:743:    const lineStart = i * LINE_BARS * BEATS_PER_BAR;
packages/arrangement/src/vocals/recut.ts:747:    if (line.length >= 4 && notes.every((n) => n.start >= lineStart + BEATS_PER_BAR - 1e-9 || n.start < lineStart)) cost += 3;
packages/arrangement/src/vocals/recut.ts:750:      const beat = n.start % BEATS_PER_BAR;
packages/arrangement/src/vocals/fit.ts:65:      const entry = merged.chords[beat.toFixed(1)];
packages/arrangement/src/vocals/catchy/repair.ts:25:const BAR_BEATS = 4;
packages/arrangement/src/vocals/catchy/repair.ts:36:  const near = Math.round((line[0]!.start - source[0]!.start) / BAR_BEATS);
packages/arrangement/src/vocals/catchy/repair.ts:37:  const shift = [near - 1, near, near + 1].map((k) => k * BAR_BEATS).reduce((best, s) => (off(s) < off(best) - 1e-6 ? s : best), near * BAR_BEATS);
packages/arrangement/src/vocals/ai-melody.ts:16:const BEATS_PER_BAR = 4;
packages/arrangement/src/vocals/ai-melody.ts:43:  const end = bars * BEATS_PER_BAR;
packages/arrangement/src/structure/index.ts:152:  if (bars > 4) return bars - (bars % 4);
packages/arrangement/src/vocals/hook-text.ts:159:  const chordAt = (beat: number) => chords[Math.min(chords.length - 1, Math.floor(beat))]!;
packages/arrangement/src/vocals/hook-text.ts:161:  const strong = notes.filter((n) => n.beat >= startBeat && (n.beat % 4 === 0 || n.beat % 4 === 2));
packages/arrangement/src/vocals/hook-text.ts:226:    const notes = parseMelody(b['melody'], bars * 4, err);
packages/arrangement/src/vocals/hook-text.ts:293:  for (let beat = 0; beat < base.properties.end * 4; beat++) chords[beatKey(beat)] = { chord: halfBarChords[Math.floor(beat / 2)]! };
packages/arrangement/src/vocals/hook-text.ts:346:    const c = entry.chords[beatKey(beat)];
packages/arrangement/src/vocals/catchy/profile-build.ts:14:const LINE_BEATS = 8;
packages/arrangement/src/vocals/catchy/profile-build.ts:43:const chordAtOf = (p: Precedent) => (beat: number): string | undefined => p.chords[`${(Math.floor(beat + EPS) + p.properties.start * 4).toFix
packages/arrangement/src/vocals/catchy/profile-build.ts:153:      const at = line * LINE_BEATS;
packages/arrangement/src/vocals/catchy/profile-build.ts:155:      if (!f || f.start >= at + LINE_BEATS - EPS) continue;
packages/arrangement/src/vocals/catchy/profile-build.ts:166:      if (next && Math.floor((next.start + PICKUP_BEATS) / LINE_BEATS) === Math.floor((n.start + PICKUP_BEATS) / LINE_BEATS) && next.start -
packages/arrangement/src/vocals/catchy/choose.ts:221:  for (let at = 0; at < bars; at += own.bars) for (const n of own.notes) if (at * 4 + n.start < bars * 4) out.push({ start: at * 4 + n.start, durat
packages/arrangement/src/vocals/catchy/choose.ts:223:  return out.map((n, i) => ({ ...n, duration: Math.min(n.duration, (out[i + 1]?.start ?? bars * 4) - n.start) })).filter((n) => n.duration > 0);
packages/arrangement/src/vocals/catchy/choose.ts:384:  for (let at = 0; at < bars * 4; at += length) for (const n of own) if (at + n.start < bars * 4) laid.push({ ...n, start: at + n.start });
packages/arrangement/src/vocals/catchy/choose.ts:386:  const clipped = laid.map((n, i) => ({ ...n, duration: Math.min(n.duration, (laid[i + 1]?.start ?? bars * 4) - n.start) }));
packages/arrangement/src/vocals/catchy/choose.ts:574:  const chords = bars[Math.floor(beat / 4) % bars.length]!.chords;
packages/arrangement/src/vocals/catchy/choose.ts:575:  const chord = chords[Math.min(chords.length - 1, Math.floor(beat % 4))];
packages/arrangement/src/vocals/catchy/profile-rules.ts:24:const LINE_BEATS = 8;
packages/arrangement/src/vocals/catchy/profile-rules.ts:183:    .filter((n) => n.start >= bar * 4 - EPS && n.start < bar * 4 + 4 - EPS)
packages/arrangement/src/vocals/catchy/profile-rules.ts:184:    .map((n) => `${+(n.start - bar * 4).toFixed(3)}:${+n.duration.toFixed(3)}`)
packages/arrangement/src/vocals/catchy/profile-rules.ts:444:    const symbol = chordAt(i * LINE_BEATS + 4);
packages/arrangement/src/vocals/catchy/profile-rules.ts:468:  const at = (line: number) => new Map(notes.filter((n) => n.start >= line * LINE_BEATS - EPS && n.start < (line + 1) * LINE_BEATS - EPS).ma
packages/arrangement/src/vocals/catchy/profile-rules.ts:526:  const at = (line: number) => new Set(notes.filter((n) => n.start >= line * LINE_BEATS - EPS && n.start < (line + 1) * LINE_BEATS - EPS).ma
packages/arrangement/src/structure/real-forms.ts:62:const round4 = (bars: number) => Math.round(bars / 4) * 4;
packages/arrangement/src/vocals/catchy/children-rules.ts:17:const LINE_BEATS = 8;
packages/arrangement/src/vocals/catchy/children-rules.ts:43:const gapFrom = (start: number, bars: number): number => Math.min((Math.floor((start + EPS) / LINE_BEATS) + 1) * LINE_BEATS, bars * 4) - ACT
packages/arrangement/src/vocals/catchy/children-rules.ts:50:    if (n.start + n.duration > gapFrom(n.start, bars) + EPS) return { ok: false, why: `the note at beat ${n.start} (${n.duration} beats) sou
packages/arrangement/src/structure/genre-forms.ts:224:export const secondsOf = (bars: number, bpm: number) => (bars * 4 * 60) / bpm;
packages/arrangement/src/edits/adlibs.ts:74:    const chord = section.bars[Math.floor(b / 4)]?.chords[b % 4];
packages/arrangement/src/edits/adlibs.ts:91:  const end = section.bars.length * 4;
packages/arrangement/src/edits/adlibs.ts:193:      const bar = Math.floor(p.start / 4 + EPS);
packages/arrangement/src/edits/adlibs.ts:194:      (bars[bar]!.notes[beatKey(p.start - bar * 4)] ??= []).push({
packages/arrangement/src/vocals/catchy/measure.ts:21:export const LINE_BEATS = 8;
packages/arrangement/src/vocals/catchy/measure.ts:33:  const lines: MelodyNote[][] = Array.from({ length: Math.ceil((bars * 4) / LINE_BEATS) }, () => []);
packages/arrangement/src/vocals/catchy/measure.ts:35:    const line = lines[n.start < 0 && n.start >= -PICKUP_MAX_BEATS ? 0 : Math.floor((n.start + EPS) / LINE_BEATS)];
packages/arrangement/src/vocals/catchy/measure.ts:53:  const sung = lines.flatMap((l, i) => (l.length > 0 ? [{ notes: l, at: i * LINE_BEATS, before: lines[i - 1]?.at(-1) }] : []));
packages/arrangement/src/vocals/catchy/measure.ts:64:    rest += Math.max(0, at + LINE_BEATS - (last.start + last.duration));
packages/arrangement/src/vocals/catchy/measure.ts:70:  const onsets = (l: readonly MelodyNote[]) => new Set(l.map((n) => Math.round((n.start % LINE_BEATS) * 4)));
packages/arrangement/src/vocals/catchy/measure.ts:104:    notes: Object.fromEntries(notes.filter((n) => Math.floor((n.start + EPS) / 4) === bar).map((n) => [String(n.start - bar * 4), [{ type: 'vocalN
packages/arrangement/src/vocals/catchy/measure.ts:107:    const at = Math.floor((line.at(-1)!.start + EPS) / LINE_BEATS) * LINE_BEATS;
packages/arrangement/src/vocals/catchy/measure.ts:109:    return { number: at / LINE_BEATS, length: line.length, runUp: marks[0]!.beat < -EPS || marks[0]!.mark === '-', strong: new Set(marks.filter((m
packages/arrangement/src/vocals/catchy/measure.ts:130:  const lines = notesByLine(notes.filter((n) => n.start < 4 * LINE_BEATS - EPS), 8).map((line) => new Map(line.map((n) => [Math.round((n.start % L
packages/arrangement/src/vocals/catchy/measure.ts:147:    .filter((n) => n.start >= 0 && n.start < bars * 4)
packages/arrangement/src/vocals/catchy/measure.ts:251:    const pickup = (n: MelodyNote) => n.start >= bars * 4 - 1 && n.duration <= 1;
packages/arrangement/src/vocals/precedents.ts:492:    chords[getBeatString(b)] = { ...c };
packages/arrangement/src/vocals/precedents.ts:493:    chords[getBeatString(b + 1)] = { ...c };
packages/arrangement/src/vocals/precedents.ts:678:      newChords[getBeatString(newBeat)] = picked.chords[beatString]!;
packages/arrangement/src/vocals/precedents.ts:704:      newChords[getBeatString(beat - offset)] = picked.chords[beatString]!;
packages/arrangement/src/vocals/precedents.ts:736:  const currentChordEntry = melodicPrecedent.chords[getBeatString(currentChordBeat)];
packages/arrangement/src/vocals/precedents.ts:742:  const plusOne = melodicPrecedent.chords[getBeatString(currentChordBeat + 1)];
packages/arrangement/src/vocals/precedents.ts:743:  const plusTwo = melodicPrecedent.chords[getBeatString(currentChordBeat + 2)];
packages/arrangement/src/vocals/precedents.ts:1347:    merged.chords[getBeatString(beat)] = { chord: melodicPrecedent.chords[beatString]!.chord };
packages/arrangement/src/vocals/precedents.ts:1431:      const barIndex = Math.floor(mergedBeat / 4) + i * patternLength;
packages/arrangement/src/vocals/precedents.ts:1432:      const beat = mergedBeat % 4;
packages/arrangement/src/vocals/precedents.ts:1526:const LINE_BEATS = 8;
packages/arrangement/src/vocals/precedents.ts:1542:  const chordAt = (beat: number) => melodic.chords[getBeatString(Math.floor(beat))]?.chord;
packages/arrangement/src/vocals/precedents.ts:1548:  for (const b of beats) lines.set(Math.floor(b / LINE_BEATS), [...(lines.get(Math.floor(b / LINE_BEATS)) ?? []), b]);
packages/arrangement/src/vocals/precedents.ts:1550:    const inLine = mel.filter((n) => Math.floor(n.beat / LINE_BEATS) === line);
packages/arrangement/src/transitions/sound.ts:103:    if (!chords || chords.length === 0) continue;
packages/arrangement/src/transitions/sound.ts:104:    const m = /[A-G][#b]?/u.exec(chords[chords.length - 1] ?? '');
packages/arrangement/src/edits/played-melody.ts:15:const BEATS_PER_BAR = 4;
packages/arrangement/src/edits/played-melody.ts:51:  const sectionBeats = first.length * BEATS_PER_BAR;
packages/arrangement/src/edits/section-chords.ts:36:    if (chords.length === 0 || beats % chords.length !== 0) {
packages/arrangement/src/edits/section-chords.ts:37:      throw new TrackEditError(400, 'bad_bar', `Bar ${i + 1} has ${chords.length} chords: a bar takes 1, 2 or ${beats} chords.`);
packages/arrangement/src/edits/ai-melody-edit.ts:21:const BEATS_PER_BAR = 4;
packages/arrangement/src/edits/ai-melody-edit.ts:27:export const AiSectionSchema = z.object({ chords: z.array(z.array(z.string().min(1)).length(BEATS_PER_BAR)).min(1), vocal: z.array(NoteSchema).min(1
packages/arrangement/src/edits/ai-melody-edit.ts:37:  const end = bars * BEATS_PER_BAR;
packages/arrangement/src/edits/ai-melody-edit.ts:38:  const span = from * BEATS_PER_BAR;
packages/arrangement/src/edits/ai-melody-edit.ts:52:  const from = s.chords.length;
packages/arrangement/src/edits/ai-melody-edit.ts:53:  return { chords: Array.from({ length: bars }, (_, i) => [...s.chords[i % from]!]), vocal: tileNotes(s.vocal, from, bars) };
packages/arrangement/src/vocals/written-lyrics.ts:939:const BEATS_PER_BAR = 4;
packages/arrangement/src/vocals/written-lyrics.ts:957:  const startOf = (barIndex: number, beat: string) => Math.round((barIndex * BEATS_PER_BAR + Number.parseFloat(beat)) * 1e6);
packages/arrangement/src/vocals/written-lyrics.ts:1002:      const at = Math.round((barIndex * BEATS_PER_BAR + Number.parseFloat(beat)) * 1e6);
packages/arrangement/src/vocals/written-lyrics.ts:1017:      const at = Math.round((barIndex * BEATS_PER_BAR + Number.parseFloat(beat)) * 1e6);
packages/arrangement/src/edits/vocal-edits.ts:576:    melody: Object.fromEntries(Array.from({ length: patternBars }, (_, b) => [`${b * 4}.0`, [{ midi: b, duration: 1 }]])),
packages/arrangement/src/edits/vocal-edits.ts:1193:const BEATS_PER_BAR = 4;
packages/arrangement/src/edits/vocal-edits.ts:1206:  const pattern = before.bars * BEATS_PER_BAR;
packages/arrangement/src/edits/drum-exercise.ts:24:const BEATS_PER_BAR = 4;
packages/arrangement/src/edits/drum-exercise.ts:46:    const bar = bars[Math.floor(h.start / BEATS_PER_BAR)];
packages/arrangement/src/edits/drum-exercise.ts:48:    const beat = h.start % BEATS_PER_BAR;
```

### packages/engine-adapter/src
```
packages/engine-adapter/src/signal-processors.ts:103:  const segLenSec = (bars * 4 * 60) / tempo;
packages/engine-adapter/src/signal-processors.ts:104:  const segLen32 = bars * 32;
packages/engine-adapter/src/signal-processors.ts:140:  const segLenPlus132Sec = (bars + 1 / 32) * 4 * 60 / tempo;
packages/engine-adapter/src/guitars.ts:388:  while (time >= 4) { time -= 4; barIndex++; }
packages/engine-adapter/src/guitars.ts:392:  const symbol = Array.isArray(chords) ? chords[beat] : undefined;
packages/engine-adapter/src/transitions.ts:414:    config: { details: { pattern: Readonly<Record<string, string>>; lengthInBars: number; stepsPerBar?: number; rise?: SnareRollRise } };
packages/engine-adapter/src/transitions.ts:433:  stepsPerBar?: number;
packages/engine-adapter/src/transitions.ts:480:          ...(input.stepsPerBar !== undefined ? { stepsPerBar: input.stepsPerBar } : {}),
packages/engine-adapter/src/transitions.ts:510:      return (bars / 2) * 32;
packages/engine-adapter/src/transitions.ts:512:      return (bars - 1) * 32;
packages/engine-adapter/src/transitions.ts:514:      return (bars - 2) * 32;
packages/engine-adapter/src/transitions.ts:516:      return (bars - 3) * 32;
packages/engine-adapter/src/transitions.ts:560:  const attackDuration = ((segmentBars - sequenceStartPosition / 32) * 4 * 60) / tempo;
packages/engine-adapter/src/transitions.ts:561:  const decayDuration = (3 * 4 * 60) / tempo;
packages/engine-adapter/src/index.ts:620:  stepsPerBar?: number;
packages/engine-adapter/src/index.ts:1249:      const stepsPerBar = drumStepsPerBar(drumsBars);
packages/engine-adapter/src/index.ts:1252:        const grid = gridFromBrainBars(drumsBars, midi, stepsPerBar);
packages/engine-adapter/src/index.ts:1263:        ...(stepsPerBar === DRUM_STEPS_PER_BAR ? {} : { stepsPerBar }),
packages/engine-adapter/src/index.ts:1436:          const rollEntry = entry as { pattern?: Record<string, string>; lengthInBars?: number; stepsPerBar?: number; rise?: SnareRollRise; soundId?: string; 
packages/engine-adapter/src/index.ts:1458:            ...(rollEntry.stepsPerBar !== undefined ? { stepsPerBar: rollEntry.stepsPerBar } : {}),
packages/engine-adapter/src/index.ts:2325:export const DRUM_STEPS_PER_BAR = 32;
packages/engine-adapter/src/index.ts:2327:export const DRUM_FINE_STEPS_PER_BAR = 192;
packages/engine-adapter/src/index.ts:2347:  const fine = drumBeats(drumBars).some((b) => on(b, DRUM_FINE_STEPS_PER_BAR / 4) && !on(b, DRUM_STEPS_PER_BAR / 4));
packages/engine-adapter/src/index.ts:2348:  return fine ? DRUM_FINE_STEPS_PER_BAR : DRUM_STEPS_PER_BAR;
packages/engine-adapter/src/index.ts:2355:function gridFromBrainBars(drumBars: BrainBar[], midi: number, stepsPerBar: number): string {
packages/engine-adapter/src/index.ts:2356:  const grid = new Array(drumBars.length * stepsPerBar).fill('0');
packages/engine-adapter/src/index.ts:2363:          const idx = Math.round((beat * stepsPerBar) / 4);
packages/engine-adapter/src/index.ts:2364:          if (idx >= 0 && idx < stepsPerBar) grid[barIdx * stepsPerBar + idx] = 'x';
```

### apps/web/wasm/engine/src
```
apps/web/wasm/engine/src/Drums.h:122:constexpr int kDrumFineStepsPerBar = 192;
apps/web/wasm/engine/src/Drums.h:124:    if (!patternObj.contains("stepsPerBar")) return kDrumStepsPerBar;
apps/web/wasm/engine/src/Drums.h:125:    const int spb = patternObj.at("stepsPerBar").get<int>();
apps/web/wasm/engine/src/Drums.h:127:        throw std::runtime_error("drum pattern stepsPerBar must be 32 or 192, got " + std::to_string(spb));
apps/web/wasm/engine/src/Drums.h:146:    const int s = ((stepInSegment % 32) + 32) % 32;
apps/web/wasm/engine/src/Drums.h:157:inline int drumVelocity(int stepInSegment, int stepsPerBar, bool hipHop) {
apps/web/wasm/engine/src/Drums.h:158:    const int per32nd = stepsPerBar / kDrumStepsPerBar;
apps/web/wasm/engine/src/Drums.h:166:inline int drumHitVelocity(char c, int stepInSegment, int stepsPerBar, bool hipHop) {
apps/web/wasm/engine/src/Drums.h:167:    if (c == 'x') return drumVelocity(stepInSegment, stepsPerBar, hipHop);
apps/web/wasm/engine/src/ResolvedEvents.h:39:    int step = 0;          // step in the clip: 32 a bar (32nds), or 192 a bar on the fine drum grid
apps/web/wasm/engine/src/ResolvedEvents.h:45:    int numSteps = 0;      // steps a bar (32, or 192 on the fine drum grid) * barsCount
apps/web/wasm/engine/src/Guitar.h:265:                        s.gridBeat = (barIndex * 4) + noteTime + s.start;
apps/web/wasm/engine/src/Guitar.h:266:                        s.start += (barIndex * 4) + noteTime + (timeOffsetSec / 60.0 * bpm);
apps/web/wasm/engine/src/Guitar.h:278:                    for (auto rn : realNotes) { rn.start += (barIndex * 4) + noteTime; out.timeNotes.push_back(rn); }
apps/web/wasm/engine/src/Guitar.h:300:                        for (auto rn : realNotes) { rn.start += (barIndex * 4) + noteStart; out.timeNotes.push_back(rn); }
apps/web/wasm/engine/src/Tonal.h:71:    while (time >= 4.0) { time -= 4.0; barIndex++; }
apps/web/wasm/engine/src/Tonal.h:75:    return Chord(chords[(int)std::trunc(time)].get<std::string>());
apps/web/wasm/engine/src/Tonal.h:246:        ret.push_back(TimeNote{nextNote, (barIndex * 4) + time, noteDuration});
apps/web/wasm/engine/src/Tonal.h:418:                        rn.start += (barIndex * 4) + noteTime;
apps/web/wasm/engine/src/Tonal.h:453:                            rn.start += (barIndex * 4) + noteStart;
apps/web/wasm/engine/src/Resolver.h:105:        out.lengthSec = totalBars * BEATS_PER_BAR * secPerBeat_;
apps/web/wasm/engine/src/Resolver.h:136:    static constexpr double BEATS_PER_BAR = 4.0;
apps/web/wasm/engine/src/Resolver.h:188:            accBeats += s.numBars * BEATS_PER_BAR;
apps/web/wasm/engine/src/Resolver.h:387:            double endSec = startSec + seg.numBars * BEATS_PER_BAR * secPerBeat_;
apps/web/wasm/engine/src/Resolver.h:473:            double endSec = (seg.startBeat + seg.numBars * BEATS_PER_BAR) * secPerBeat_;
apps/web/wasm/engine/src/Resolver.h:534:                int beats = (int)((double)seg.numBars * BEATS_PER_BAR + stretchStart);
apps/web/wasm/engine/src/Resolver.h:596:            const double endSec = startSec + barsCount * BEATS_PER_BAR * secPerBeat_;
apps/web/wasm/engine/src/Resolver.h:711:            c.endSec = c.startSec + seg.numBars * BEATS_PER_BAR * secPerBeat_;
apps/web/wasm/engine/src/Resolver.h:889:            int stepsPerBar = 32;
apps/web/wasm/engine/src/Resolver.h:890:            if (details.contains("stepsPerBar")) {
apps/web/wasm/engine/src/Resolver.h:891:                if (!details.at("stepsPerBar").is_number_integer()
apps/web/wasm/engine/src/Resolver.h:892:                    || (details.at("stepsPerBar").get<int>() != 32 && details.at("stepsPerBar").get<int>() != 192))
apps/web/wasm/engine/src/Resolver.h:893:                    throw std::runtime_error(at + ": `stepsPerBar` must be 32 or 192");
apps/web/wasm/engine/src/Resolver.h:894:                stepsPerBar = details.at("stepsPerBar").get<int>();
apps/web/wasm/engine/src/Resolver.h:896:            const int barsCount = (int)grids.front().size() / stepsPerBar;
apps/web/wasm/engine/src/Resolver.h:898:            const int numSteps = stepsPerBar * barsCount;
apps/web/wasm/engine/src/Resolver.h:905:            c.endSec = c.startSec + barsCount * BEATS_PER_BAR * secPerBeat_;
```

### apps/brain/src
```
apps/brain/src/casting/video.ts:52:const BEATS_PER_BAR = 4;
apps/brain/src/casting/video.ts:63:  const secPerBar = (BEATS_PER_BAR * 60) / song.bpm;
apps/brain/src/casting/video.ts:113:  const secPerBar = (BEATS_PER_BAR * 60) / song.bpm;
apps/brain/src/sing/singTask.ts:425:  const after = section.restAfter === null ? null : section.sectionBars * 4 + section.restAfter;
apps/brain/src/sing/transcribeTask.ts:72:const BEATS_PER_BAR = 4;
apps/brain/src/sing/transcribeTask.ts:195:  return s.bars.length * BEATS_PER_BAR;
apps/brain/src/musicVideo/input.ts:12:const BEATS_PER_BAR = 4;
apps/brain/src/musicVideo/input.ts:23:        if ((evs ?? []).some((e) => (e as { type?: string }).type === 'vocalNote')) out.push(Math.round(((bar + i) * BEATS_PER_BAR + Number.parseFloat(beat)) * se
apps/brain/src/render/loudnessCheck.ts:94:    return { section: s.name, startSec, endSec: startSec + (s.bars.length * 4 * 60) / song.bpm };
apps/brain/src/routes/hum.ts:344:        if (!edit.melody.some((n) => keepBars.includes(Math.floor(n.beat / 4)))) {
apps/brain/src/assistant/summary.ts:15:    .map((b) => b.chords.filter((c, i) => i === 0 || c !== b.chords[i - 1]).join(' '))
apps/brain/src/avatars/avatarBuildTask.ts:19:export const BUILD_KEEP_MS = 24 * 60 * 60 * 1000;
apps/brain/src/sing/dropChops.ts:34:const BEATS_PER_BAR = 4;
apps/brain/src/sing/dropChops.ts:35:const STEPS_PER_BAR = 16;
apps/brain/src/sing/dropChops.ts:477:  const endSec = sectionStartSec(song, last.name) + last.bars.length * BEATS_PER_BAR * spb;
apps/brain/src/sing/dropChops.ts:506:      const at = dropStart + bar * BEATS_PER_BAR * spb;
apps/brain/src/sing/dropChops.ts:510:        const next = onsets[i + 1] ?? 2 * STEPS_PER_BAR;
apps/brain/src/sing/dropChops.ts:513:        const barOf = bar + Math.floor(o / STEPS_PER_BAR);
apps/brain/src/sing/dropChops.ts:514:        const chord = d.bars[barOf]?.chords[Math.floor((o % STEPS_PER_BAR) / 4)];
apps/brain/src/sing/dropChops.ts:517:        if (onChord && chord === undefined) throw new Error(`renderChops: ${d.name} has no chord at bar ${barOf + 1}, step ${o % STEPS_PER_BAR}`);
apps/brain/src/aiSong/aiSongBuild.ts:64:    if (aiLinesFor(s.chords.length) === 0) continue;
apps/brain/src/aiSong/aiSongBuild.ts:67:      out[s.name] = filled(lyrics[verses[verse % verses.length]!]!, s.chords.length);
apps/brain/src/aiSong/aiSongBuild.ts:72:    if (words) out[s.name] = filled(words, s.chords.length);
apps/brain/src/aiSong/aiSongBuild.ts:92:      structure: score.sections.map((s) => ({ name: s.name, bars: s.chords.length })),
apps/brain/src/aiSong/aiSongBuild.ts:101:  const aiNotes = (s: ScoreSection) => ({ bars: s.chords.length, notes: s.vocal.map((n) => ({ start: n.start, duration: n.duration, midi: n.midi })) });
apps/brain/src/aiSong/aiSongTask.ts:83:export const formSeconds = (bars: number, bpm: number): number => Math.min(600, Math.max(10, Math.round((bars * 4 * 60) / bpm)));
apps/brain/src/aiSong/aiSongTask.ts:163:    (s) => `${s.sections.map((x) => `${x.name} (${x.chords.length} bars)`).join(', ')}; ${s.key}`,
apps/brain/src/video/videoInput.ts:18:const BEATS_PER_BAR = 4;
apps/brain/src/video/videoInput.ts:66:        const startBeat = (barStart + barIdx) * BEATS_PER_BAR + beat;
apps/brain/src/video/videoInput.ts:132:  const secPerBar = (BEATS_PER_BAR * 60) / song.bpm;
apps/brain/src/video/videoInput.ts:140:  return { bpm: song.bpm, firstBeatSeconds: 0, beatsPerBar: BEATS_PER_BAR, sections };
apps/brain/src/musicVideo/facts.ts:10:const BEATS_PER_BAR = 4;
apps/brain/src/musicVideo/facts.ts:46:      .map((l) => ({ text: l.text, beats: l.startSeconds / secPerBeat - fromBar * BEATS_PER_BAR }))
apps/brain/src/musicVideo/facts.ts:47:      .filter((l) => l.beats >= -1e-6 && l.beats < bars * BEATS_PER_BAR - 1e-6)
apps/brain/src/musicVideo/facts.ts:50:        const q = Math.floor(Math.max(0, l.beats) * 4 + 1e-6) / 4;
apps/brain/src/musicVideo/facts.ts:51:        return { text: l.text, bar: Math.floor(q / BEATS_PER_BAR), beat: q % BEATS_PER_BAR };
apps/brain/src/musicVideo/facts.ts:53:    return { name: seg.name, fromBar, toBar: fromBar + bars, bars, seconds: Math.round(bars * BEATS_PER_BAR * secPerBeat * 10) / 10, lines: inside, rapLines: rap[
apps/brain/src/musicVideo/facts.ts:55:  return { title, ...(song.genre ? { genre: song.genre } : {}), bpm: song.bpm, beatsPerBar: BEATS_PER_BAR, sections };
apps/brain/src/auth/middleware.ts:10:export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
apps/brain/src/routes/patterns.ts:304:      const secPerBar = (4 * 60) / song.bpm;
apps/brain/src/ace/aceLayerTask.ts:79:const BEATS_PER_BAR = 4;
apps/brain/src/ace/aceLayerTask.ts:333:  const secPerBar = (BEATS_PER_BAR * 60) / input.bpm;
apps/brain/src/hum/fit.ts:96:  let barStart = Math.floor(first / 4) * 4;
apps/brain/src/hum/fit.ts:118:  const end = hummedBars * 4;
apps/brain/src/hum/fit.ts:166:  const end = hummedBars * 4;
apps/brain/src/hum/fit.ts:214:  const barOf = (n: BeatNote) => Math.floor(n.beat / 4);
apps/brain/src/aiSong/aceScore.ts:44:const BEATS_PER_BAR = 4;
apps/brain/src/aiSong/aceScore.ts:47:const METRES: Readonly<Record<string, number>> = { '4/4': 4, C: 4, '2/4': 2 };
apps/brain/src/aiSong/aceScore.ts:286:  if (barBeats === undefined) throw new Error(`the AI's score is in ${metre.trim()}; Casperaki songs are in 4/4`);
apps/brain/src/aiSong/aceScore.ts:305:    const padded = at === 0 && (first.bars * barBeats) % BEATS_PER_BAR !== 0 ? readVoice(`z${(BEATS_PER_BAR - ((first.bars * barBeats) % BEATS_PER_BAR)) / unitBea
apps/brain/src/aiSong/aceScore.ts:308:    if (beats % BEATS_PER_BAR !== 0) throw new Error(`the AI's score has ${voice.bars} bars of ${metre.trim()} in ${s.label}, which do not make whole 4/4 bars`);
apps/brain/src/aiSong/aceScore.ts:309:    const r = { ...voice, bars: beats / BEATS_PER_BAR };
apps/brain/src/aiSong/aceScore.ts:333:    const end = r.from + r.bars * BEATS_PER_BAR;
apps/brain/src/aiSong/aceScore.ts:343:      chords: Array.from({ length: r.bars }, (_, bar) => Array.from({ length: BEATS_PER_BAR }, (_, beat) => chordAt(r.from + bar * BEATS_PER_BAR + beat))),
apps/brain/src/melodies/melodyLibrary.ts:393:    if (input.chords.length !== want) {
apps/brain/src/melodies/melodyLibrary.ts:397:        want === 0 ? `chords: ${bankId}/${id} has no chords, got ${input.chords.length}.` : `chords: ${bankId}/${id} has ${bars} bars, so ${want} half-bar 
apps/brain/src/melodies/melodyLibrary.ts:409:      if (input.chords[slot] === storedHalfBars[slot]) chords[beat] = { chord: c.chord };
apps/brain/src/assistant/explain.ts:13:const BEATS_PER_BAR = 4;
apps/brain/src/assistant/explain.ts:66:const chordsOf = (bar: Segment['bars'][number]) => bar.chords.filter((c, i) => i === 0 || c !== bar.chords[i - 1]).map(String);
apps/brain/src/assistant/explain.ts:116:                start: b * BEATS_PER_BAR + Number(beat),
apps/brain/src/assistant/explain.ts:126:    .filter((n) => n.start < barsOf(seg) * BEATS_PER_BAR)
apps/brain/src/assistant/explain.ts:141:const beatOf = (start: number) => String(Number(((start % BEATS_PER_BAR) + 1).toFixed(2)));
apps/brain/src/assistant/explain.ts:142:const place = (start: number) => `bar ${Math.floor(start / BEATS_PER_BAR) + 1} beat ${beatOf(start)}`;
apps/brain/src/assistant/explain.ts:164:    const bar = seg.bars[Math.floor(start / BEATS_PER_BAR)];
apps/brain/src/assistant/explain.ts:165:    const chord = bar?.chords[Math.min(bar.chords.length - 1, Math.floor(((start % BEATS_PER_BAR) / BEATS_PER_BAR) * bar.chords.length))];
apps/brain/src/assistant/explain.ts:171:  const rhythm = (l: readonly SungNote[]) => l.map((n) => `${(n.start % BEATS_PER_BAR) + (Math.floor(n.start / BEATS_PER_BAR) - Math.floor(l[0]!.start / BEATS_P
apps/brain/src/assistant/explain.ts:208:    if (volume.length >= bars * BEATS_PER_BAR * 4) out.push(`it ducks by up to ${Math.round(most - least)} dB on the beat and swells back (a pump that makes roo
apps/brain/src/assistant/explain.ts:265:    const to = from + barsOf(s) * BEATS_PER_BAR;
apps/brain/src/assistant/explain.ts:290:  const total = (to - from) / BEATS_PER_BAR;
apps/brain/src/assistant/explain.ts:293:    const here = (start: number) => Math.floor((start - from) / BEATS_PER_BAR) === b;
apps/brain/src/hum/sectionChords.ts:11:const BEATS_PER_BAR = 4;
apps/brain/src/hum/sectionChords.ts:27:    const start = first * BEATS_PER_BAR;
apps/brain/src/hum/sectionChords.ts:28:    const end = start + windowBars * BEATS_PER_BAR;
apps/brain/src/hum/sectionChords.ts:51:            return { beat: i * BEATS_PER_BAR + Number.parseFloat(at), midi: n.note, duration: n.duration };
apps/brain/src/export/dawExportService.ts:203:      const secPerBar = (4 * 60) / song.bpm;
apps/brain/src/export/dawExportService.ts:254:    `Tempo ${song.bpm} BPM, 4/4. Length ${lengthSec.toFixed(1)} s (the last seconds are the effects' tail).`,
apps/brain/src/aiSong/aiMelodyTask.ts:88:  const score = await step('read', async () => parseAceScore(abc), (s) => `${s.sections.map((x) => `${x.name} (${x.chords.length} bars)`).join(', ')}; ${s.key}
apps/brain/src/aiSong/aiMelodyTask.ts:104:    (r) => r.types.map((t) => `${t}: ${r.sections[t]!.chords.length} bars`).join(', '),
```

### apps/web/src
```
apps/web/src/schools/production/lessonAudio.ts:42:  return { start, end: start + (s.bars.length * 4 * 60) / song.bpm };
apps/web/src/pages/MelodyLibraryPage.tsx:356:  edit: startEdit(e.melody, e.chords, e.bars * 4),
apps/web/src/pages/MelodyLibraryPage.tsx:592:              {cur.chords.length ? (
apps/web/src/schools/drums/checks.ts:17:  for (let beat = 0; beat < e.bars * 4; beat++) if (!times.has(beat)) out.add('rests')
apps/web/src/schools/drums/checks.ts:30:      const where = `${at}, bar ${Math.floor(t / 4) + 1}, beat ${(t % 4) + 1}`
apps/web/src/schools/drums/checks.ts:32:      if (t >= e.bars * 4) problems.push(`${where}: after the last bar`)
apps/web/src/editor/sequencer/Ruler.tsx:4:import { BEATS_PER_BAR, type SequencerModel } from '../sequencerModel';
apps/web/src/editor/sequencer/Ruler.tsx:307:          ? Array.from({ length: model.totalBars * BEATS_PER_BAR }, (_, b) =>
apps/web/src/editor/sequencer/Ruler.tsx:308:              b % BEATS_PER_BAR ? (
apps/web/src/editor/sequencer/Ruler.tsx:312:                  style={{ left: (b / BEATS_PER_BAR) * px }}
apps/web/src/editor/sequencer/Ruler.tsx:397:  const beat = Math.round((bar - whole) * BEATS_PER_BAR) + 1;
apps/web/src/pages/ProjectsPage.tsx:49:  const sec = Math.round((bars * 4 * 60) / p.bpm);
apps/web/src/pages/HumSongPage.tsx:51:const BEATS_PER_BAR = 4;
apps/web/src/pages/HumSongPage.tsx:165:      const hummed = transposed(a.melody.filter((n) => n.beat < a.hummedBars * BEATS_PER_BAR), shift);
apps/web/src/pages/HumSongPage.tsx:250:          click(ctx, countInAt + next * spb, next % BEATS_PER_BAR === 0);
apps/web/src/pages/HumSongPage.tsx:254:        if (k >= 0) setBeatShown({ bar: Math.floor(k / BEATS_PER_BAR), beat: (k % BEATS_PER_BAR) + 1 });
apps/web/src/pages/HumSongPage.tsx:255:        setPhase(k < BEATS_PER_BAR ? 'countIn' : 'recording');
apps/web/src/pages/HumSongPage.tsx:285:    const firstBeatSec = t.countInAt !== undefined ? t.countInAt + BEATS_PER_BAR * t.spb + latency - t.firstSampleAt : undefined;
apps/web/src/pages/HumSongPage.tsx:718:                beats={8 * BEATS_PER_BAR}
apps/web/src/editor/MusicVideoView.tsx:15:import { BEATS_PER_BAR, buildSequencerModel } from './sequencerModel';
apps/web/src/editor/MusicVideoView.tsx:375:  const secPerBar = (BEATS_PER_BAR * 60) / song.bpm;
apps/web/src/schools/drums/notation.ts:31:    const said = times.flatMap((t, i) => (t >= first * 4 && t < (first + barsPerLine) * 4 ? [e.words ? e.words[i]! : countAt(t)] : []))
apps/web/src/schools/drums/notation.ts:34:  return ['X:1', 'M:4/4', 'L:1/8', `Q:1/4=${e.bpm}`, 'K:C clef=perc', 'V:1 clef=perc stem=up', ...lines].join('\n')
apps/web/src/patterns/ChordToneGrid.tsx:26:  const beats = pattern.bars * 4;
apps/web/src/editor/AssistantPanel.tsx:192:      const secPerBar = (4 * 60) / viewSong.bpm;
apps/web/src/editor/AssistantPanel.tsx:249:          transport.seek(a.section !== undefined ? sectionSpan(a.section).start : (a.bar! - 1) * ((4 * 60) / viewSong.bpm));
apps/web/src/editor/sequencerModel.ts:19:export const BEATS_PER_BAR = 4;
apps/web/src/editor/sequencerModel.ts:291:            notes.push(...eventNotes(ev, (sec.startBar + barIdx) * BEATS_PER_BAR + beat));
apps/web/src/editor/sequencerModel.ts:342:    const startBar = at.startSec / secPerBeat / BEATS_PER_BAR;
apps/web/src/editor/sequencerModel.ts:344:    const q = (beats: number) => Math.round(beats * 4) / 4;
apps/web/src/editor/sequencerModel.ts:355:      { section: holding >= 0 ? holding : 0, startBar, bars: w.lengthSec / secPerBeat / BEATS_PER_BAR, notes, ...(stale ? { stale: true } : {}) },
apps/web/src/export/ExportDialog.tsx:97:  const secondsPerBar = (60 / viewSong.bpm) * 4;
apps/web/src/editor/sequencer/soloPlay.ts:10:import { BEATS_PER_BAR } from '../sequencerModel';
apps/web/src/editor/sequencer/soloPlay.ts:88:    const spb = p.patternSecondsPerBar / BEATS_PER_BAR;
apps/web/src/editor/sequencer/soloPlay.ts:91:  const spb = p.songSecondsPerBar / BEATS_PER_BAR;
apps/web/src/editor/sequencer/soloPlay.ts:206:  const beat = ((songSec - sectionStartBar * songSecondsPerBar) / songSecondsPerBar) * BEATS_PER_BAR;
apps/web/src/editor/sequencer/soloPlay.ts:207:  return beat >= 0 && beat < sectionBars * BEATS_PER_BAR ? beat : undefined;
apps/web/src/editor/sequencer/TrackCanvas.tsx:3:import { BEATS_PER_BAR, type SeqTrack, type SequencerModel } from '../sequencerModel';
apps/web/src/editor/sequencer/TrackCanvas.tsx:66:      for (let b = 0; b < model.totalBars * BEATS_PER_BAR; b++) {
apps/web/src/editor/sequencer/TrackCanvas.tsx:67:        if (b % BEATS_PER_BAR) g.fillRect(Math.round((b / BEATS_PER_BAR) * px), 0, 1, ROW_H);
apps/web/src/editor/sequencer/TrackCanvas.tsx:71:      g.fillStyle = bar % 4 === 0 ? 'rgba(255,255,255,0.11)' : 'rgba(255,255,255,0.06)';
apps/web/src/editor/sequencer/TrackCanvas.tsx:199:        const nx = (n.start / BEATS_PER_BAR) * px;
apps/web/src/editor/sequencer/TrackCanvas.tsx:200:        const nw = Math.max(1.2, (n.length / BEATS_PER_BAR) * px - 0.5);
apps/web/src/editor/sequencer/drumNotation.ts:122:  return ['X:1', 'M:4/4', 'L:1/32', `Q:1/4=${o.bpm}`, 'K:C clef=perc', `${out.join(' ')} |]`].join('\n');
apps/web/src/layout/Transport.tsx:28:    const secondsPerBar = (4 * 60) / viewSong.bpm;
apps/web/src/layout/Transport.tsx:139:  const bar = Math.floor(beatsIn / 4) + 1;
apps/web/src/layout/Transport.tsx:140:  const beat = Math.floor(beatsIn % 4) + 1;
apps/web/src/hum/playPhrase.ts:38:  beats: number = chords.length * 2,
apps/web/src/export/midi.ts:57:  for (const s of info.sections) midi.header.meta.push({ type: 'marker', text: s.name, ticks: s.startBar * 4 * PPQ });
apps/web/src/editor/recordTrack.ts:10:const BEATS_PER_BAR = 4;
apps/web/src/editor/recordTrack.ts:39:  const bar = BEATS_PER_BAR * spb;
apps/web/src/editor/recordTrack.ts:45:      for (let k = 0; k < BEATS_PER_BAR; k++) click(ctx, livePlayer.contextTimeOf(o.startSec - bar + k * spb), k === 0);
apps/web/src/editor/recordTrack.ts:49:      for (let k = 0; k < BEATS_PER_BAR; k++) click(ctx, t0 + k * spb, k === 0);
apps/web/src/editor/recordTrack.ts:65:        if (at >= ctx.currentTime) click(ctx, at, k % BEATS_PER_BAR === 0);
apps/web/src/editor/sequencer/vocalFxTimeline.ts:176:  const bar = (4 * 60) / song.bpm;
apps/web/src/editor/sequencer/DrumLearnView.tsx:24:  const inBar = beat === undefined ? undefined : ((beat % 4) + 4) % 4;
apps/web/src/editor/sequencer/DrumLearnView.tsx:59:  const inBar = beat === undefined ? undefined : ((beat % 4) + 4) % 4;
apps/web/src/editor/sequencer/ClipDetail.tsx:7:import { BEATS_PER_BAR, DRUM_KIT, DRUM_ROLE_BY_PITCH, drumName, midiName, type SeqClip, type SeqNote, type SeqSection, type SeqTrack } from '../sequencer
apps/web/src/editor/sequencer/ClipDetail.tsx:297:  const startBeat = clip.startBar * BEATS_PER_BAR;
apps/web/src/editor/sequencer/ClipDetail.tsx:368:    sectionBeats: clip.bars * BEATS_PER_BAR,
apps/web/src/editor/sequencer/ClipDetail.tsx:400:    () => (lead ? chordTargets(lead.sections, targets, clip.bars * BEATS_PER_BAR) : { sections: [section.name], leftOut: [] }),
apps/web/src/editor/sequencer/ClipDetail.tsx:423:    <SectionChordLane chordsByBar={section.chordsByBar} bars={clip.bars} pxPerBar={pxPerBeat * BEATS_PER_BAR} labelW={LABEL_W} leadW={leadIn ? LEAD_IN_
apps/web/src/editor/sequencer/ClipDetail.tsx:481:  const beats = clip.bars * BEATS_PER_BAR;
apps/web/src/editor/sequencer/ClipDetail.tsx:485:  const patternBeats = track.isDrums ? BEATS_PER_BAR : beats;
apps/web/src/editor/sequencer/ClipDetail.tsx:943:              head={previewBeat !== undefined ? previewBeat % BEATS_PER_BAR : undefined}
apps/web/src/editor/sequencer/ClipDetail.tsx:1259:  const cellsPerBeat = grid / BEATS_PER_BAR;
apps/web/src/editor/sequencer/ClipDetail.tsx:1265:        Math.floor(b / BEATS_PER_BAR) % 2 ? (
apps/web/src/editor/sequencer/ClipDetail.tsx:1270:        const onBar = (c / cellsPerBeat) % BEATS_PER_BAR === 0;
apps/web/src/editor/sequencer/ClipDetail.tsx:1497:  const unit = BEATS_PER_BAR / grid;
apps/web/src/editor/sequencer/ClipDetail.tsx:1561:  const barPx = pxPerBeat * BEATS_PER_BAR;
apps/web/src/editor/sequencer/ClipDetail.tsx:1566:        const onBar = b % BEATS_PER_BAR === 0;
apps/web/src/editor/sequencer/ClipDetail.tsx:1567:        const bar = Math.floor(b / BEATS_PER_BAR);
apps/web/src/editor/sequencer/ClipDetail.tsx:1576:            {onBar ? bar + 1 : `.${(b % BEATS_PER_BAR) + 1}`}
apps/web/src/editor/sequencer/ClipDetail.tsx:1598:    const bar = Math.floor(n.start / BEATS_PER_BAR + 1e-9);
apps/web/src/editor/sequencer/ClipDetail.tsx:1600:    const step = Math.round((n.start - bar * BEATS_PER_BAR) * STEPS_PER_BEAT_32);
apps/web/src/editor/sequencer/ClipDetail.tsx:1601:    if (step < 0 || step >= 32) continue;
apps/web/src/editor/sequencer/ClipDetail.tsx:1644:  const stepsPerCell = 32 / grid;
apps/web/src/editor/sequencer/ClipDetail.tsx:1645:  const cellW = (pxPerBeat * BEATS_PER_BAR) / grid;
apps/web/src/editor/sequencer/ClipDetail.tsx:1647:  const gridW = pxPerBeat * BEATS_PER_BAR;
apps/web/src/editor/sequencer/ClipDetail.tsx:1650:    <Selectable beats={BEATS_PER_BAR} pxPerBeat={pxPerBeat} grid={grid} {...selection}>
apps/web/src/editor/sequencer/ClipDetail.tsx:1702:          <GridColumns beats={BEATS_PER_BAR} grid={grid} pxPerBeat={pxPerBeat} height={height} />
apps/web/src/editor/sequencer/ChopsWindow.tsx:74:const BEATS_PER_BAR = 4;
apps/web/src/editor/sequencer/ChopsWindow.tsx:103:  const beatSec = secondsPerBar / BEATS_PER_BAR;
apps/web/src/editor/sequencer/ChopsWindow.tsx:119:          className={`absolute top-0 bottom-0 w-px ${b % BEATS_PER_BAR === 0 ? 'bg-white/25' : 'bg-white/8'}`}
apps/web/src/editor/sequencer/ChopsWindow.tsx:122:          {b % BEATS_PER_BAR === 0 ? <span className="absolute top-1 left-1 font-mono text-[10px] text-white/45">{b / BEATS_PER_BAR + 1}</span> : null
apps/web/src/schools/piano/noteGuess.ts:84:    'M:4/4',
apps/web/src/editor/sequencer/TrackOverview.tsx:4:import { BEATS_PER_BAR, type SeqNote, type SeqSection, type SeqTrack } from '../sequencerModel';
apps/web/src/editor/sequencer/TrackOverview.tsx:54:  const [pxPerBeat, setPxPerBeat] = useState(() => Math.max(2, Math.min(240, (Math.min(1240, window.innerWidth - 32) - LABEL_W - 40) / (totalBars * B
apps/web/src/editor/sequencer/TrackOverview.tsx:58:  const beats = totalBars * BEATS_PER_BAR;
apps/web/src/editor/sequencer/TrackOverview.tsx:187:          style={{ left: s.startBar * BEATS_PER_BAR * pxPerBeat, width: s.bars * BEATS_PER_BAR * pxPerBeat, borderColor: s.color, background: `color
apps/web/src/editor/songFacts.ts:25:const BEATS_PER_BAR = 4;
apps/web/src/editor/songFacts.ts:46:  const secPerBar = (BEATS_PER_BAR * 60) / bpm;
apps/web/src/editor/sounds/SoundBrowser.tsx:415:    info = { loop: p.loop, end: (p.bars * 4 * 60) / p.bpm };
apps/web/src/editor/sequencer/TabStrip.tsx:37:        {Array.from({ length: Math.floor(beats / 4) + 1 }, (_, b) => (
apps/web/src/editor/sequencer/TabStrip.tsx:38:          <line key={`bar${b}`} x1={x(b * 4)} x2={x(b * 4)} y1={y(strings - 1)} y2={y(0)} stroke="#15161a" strokeWidth={1} />
apps/web/src/patterns/GuitarGrid.tsx:17:  const beats = pattern.bars * 4;
apps/web/src/editor/sequencer/vocalFxList.ts:85:  const bar = (4 * 60) / song.bpm;
apps/web/src/patterns/BassGrid.tsx:15:  const beats = Math.max(8, Math.ceil(end / 4) * 4);
apps/web/src/editor/bandView/BandView.tsx:88:  const totalBeats = model.totalBars * 4;
apps/web/src/editor/bandView/BandView.tsx:109:      .map((c) => ({ start: c.startBar * 4, end: (c.startBar + c.bars) * 4, lines: c.text ?? [] }));
apps/web/src/editor/sequencer/guitarChords.ts:14:  const bar = chordsByBar[Math.floor(beat / 4)];
apps/web/src/editor/sequencer/guitarChords.ts:16:  return bar[Math.min(bar.length - 1, Math.floor(((beat % 4) / 4) * bar.length))];
apps/web/src/editor/sequencer/guitarChords.ts:72:  return ['X:1', 'M:4/4', 'L:1/16', `Q:1/4=${o.bpm}`, 'K:C', `${out.join(' ')} |]`].join('\n');
apps/web/src/hum/halfBars.ts:8:    if (s === 0 || c !== chords[s - 1]) m.set(s * 8, c);
apps/web/src/patterns/DrumGrid.tsx:32:  const beats = Math.max(8, Math.ceil((lastBeat + 0.01) / 4) * 4);
apps/web/src/editor/TimelineView.tsx:75:import { BEATS_PER_BAR, buildSequencerModel, clipTakes, trackOffersRap, type SeqNote, type SeqSection, type SeqTrack } from './sequencerModel';
apps/web/src/editor/TimelineView.tsx:412:  const secondsPerBar = (BEATS_PER_BAR * 60) / bpm;
apps/web/src/editor/TimelineView.tsx:472:  const previewSecondsPerBar = (BEATS_PER_BAR * 60) / (practiceBpm ?? bpm);
apps/web/src/editor/TimelineView.tsx:484:          overrideBars: [drumBarNotes(drumBarPattern(clip.notes.map((n) => ({ ...n, start: n.start - clip.startBar * BEATS_PER_BAR })), clip.bars))],
apps/web/src/editor/TimelineView.tsx:682:  const previewAudioSecondsPerBar = (BEATS_PER_BAR * 60) / previewAudioBpm;
apps/web/src/editor/TimelineView.tsx:695:        secOf: (beat) => (beat / BEATS_PER_BAR) * previewSecondsPerBar,
apps/web/src/editor/TimelineView.tsx:707:      secOf: (beat) => sectionAt + (beat / BEATS_PER_BAR) * secondsPerBar,
apps/web/src/editor/TimelineView.tsx:921:  const bandBeat = usePlayClock(bandOpen && isThisSong && playing ? (currentSeconds / secondsPerBar) * BEATS_PER_BAR : undefined, bpm);
apps/web/src/editor/TimelineView.tsx:1983:                detailPlan({ alone: false, fromBeat: 0, toBeat: sec.bars * BEATS_PER_BAR, sectionStartBar: sec.startBar, patternSecondsPerBar: previewSecondsP
apps/web/src/editor/TimelineView.tsx:1995:                  return delay ? (CHOP_ECHO_BEATS[delay] * secondsPerBar) / BEATS_PER_BAR : undefined;
apps/web/src/editor/TimelineView.tsx:2292:              ? { notes: detailClip.notes.filter((n) => n.pitch !== null).map((n) => ({ ...n, start: n.start - detailClip.startBar * BEATS_PER_BAR })) }
apps/web/src/editor/TimelineView.tsx:2405:                            detailClip.notes.filter((n) => n.pitch !== null).map((n) => n.start - detailClip.startBar * BEATS_PER_BAR).sort((a, b) => a - b),
apps/web/src/editor/TimelineView.tsx:2480:                ? (previewSeconds / previewAudioSecondsPerBar) * BEATS_PER_BAR
apps/web/src/editor/TimelineView.tsx:2522:          playheadBeat={isThisSong && playing ? (currentSeconds / secondsPerBar) * BEATS_PER_BAR : undefined}
apps/web/src/editor/TimelineView.tsx:3168:    const from = sec.startBar * BEATS_PER_BAR;
apps/web/src/editor/TimelineView.tsx:3172:      beats: sec.bars * BEATS_PER_BAR,
apps/web/src/hum/HumChordRow.tsx:39:    s > 0 && chords[s - 1] === chords[s] ? 'text-white/30' : 'font-semibold text-white'
apps/web/src/hum/HumChordRow.tsx:47:      <div className="grid flex-1" style={{ gridTemplateColumns: `repeat(${chords.length}, minmax(0, 1fr))` }}>
apps/web/src/hum/HumChordRow.tsx:86:      <div className="grid flex-1" style={{ gridTemplateColumns: `repeat(${chords.length}, minmax(0, 1fr))` }}>
apps/web/src/hum/songTarget.ts:10:const BEATS_PER_BAR = 4;
apps/web/src/hum/songTarget.ts:35:    if (chords.length === 0) throw new Error(`bar ${(bar % seg.bars.length) + 1} of ${seg.name} has no chord`);
apps/web/src/hum/songTarget.ts:36:    out.push(chords[0]!, chords[Math.floor(chords.length / 2)]!);
apps/web/src/hum/songTarget.ts:43:  const end = HUM_BARS * BEATS_PER_BAR;
apps/web/src/hum/HumPianoRoll.tsx:184:    const bar = Math.floor(beat / 4);
apps/web/src/hum/HumPianoRoll.tsx:215:        <span className="pointer-events-none absolute bottom-0 top-0 bg-white/[0.06]" style={{ left: 0, width: pct(hummedBars * 4) }} />
apps/web/src/hum/HumPianoRoll.tsx:239:              title={`${midiName(n.midi)}, bar ${Math.floor(n.beat / 4) + 1} beat ${+((n.beat % 4) + 1).toFixed(2)}, ${n.duration} beat${n.duration === 1 ? '' : '
apps/web/src/hum/melodyEdit.ts:28:const barOf = (beat: number) => Math.floor(beat / 4);
apps/web/src/hum/melodyEdit.ts:39:  if (!Number.isInteger(beats / 4) || beats <= 0) throw new Error(`melodyEdit: ${beats} beats is not whole bars`);
apps/web/src/hum/melodyEdit.ts:110:  if (slot < 0 || slot >= e.chords.length || e.chords[slot] === chord) return e;
apps/web/src/editor/sequencer/notation.ts:287:  STEPS_PER_BAR: number,
apps/web/src/editor/sequencer/notation.ts:324:      const lead = (STEPS_PER_BAR - (start % STEPS_PER_BAR)) % STEPS_PER_BAR;
apps/web/src/editor/sequencer/notation.ts:326:        for (const w of pieces(start, lead, STEPS_PER_BAR)) {
apps/web/src/editor/sequencer/notation.ts:333:      if (start % STEPS_PER_BAR === 0 && len >= STEPS_PER_BAR) {
apps/web/src/editor/sequencer/notation.ts:334:        let bars = Math.floor(len / STEPS_PER_BAR);
apps/web/src/editor/sequencer/notation.ts:335:        let bar = start / STEPS_PER_BAR;
apps/web/src/editor/sequencer/notation.ts:345:          out += run === 1 ? `z${STEPS_PER_BAR} ` : `Z${run} `;
apps/web/src/editor/sequencer/notation.ts:346:          pos += run * STEPS_PER_BAR;
apps/web/src/editor/sequencer/notation.ts:350:        const tail = len % STEPS_PER_BAR;
apps/web/src/editor/sequencer/notation.ts:356:        for (const w of pieces(start, len, STEPS_PER_BAR)) {
apps/web/src/editor/sequencer/notation.ts:357:          if (pos > 0 && pos % STEPS_PER_BAR === 0) {
apps/web/src/editor/sequencer/notation.ts:361:          const tailMark = pos % STEPS_PER_BAR === 0 ? marks.get(pos / STEPS_PER_BAR) : undefined;
apps/web/src/editor/sequencer/notation.ts:369:    const parts = pieces(ev.start, ev.length, STEPS_PER_BAR);
apps/web/src/editor/sequencer/notation.ts:371:      if (pos > 0 && pos % STEPS_PER_BAR === 0) {
apps/web/src/editor/sequencer/notation.ts:377:      const mark = pos % STEPS_PER_BAR === 0 ? marks.get(pos / STEPS_PER_BAR) : undefined;
apps/web/src/editor/sequencer/notation.ts:472:  const STEPS_PER_BAR = meter * STEPS_PER_BEAT;
apps/web/src/editor/sequencer/notation.ts:474:  if (total <= 0 || total % STEPS_PER_BAR !== 0) throw new Error(`notesToAbc: ${opts.beats} beats is not whole bars of ${meter}/4`);
apps/web/src/editor/sequencer/notation.ts:504:    const lines = abcLines(staffMeasures(events, STEPS_PER_BAR, key, marks, chords.size === 0, chords, chords, sung, keepCase), perLine);
apps/web/src/editor/sequencer/notation.ts:513:  const up = abcLines(staffMeasures(upEvents, STEPS_PER_BAR, key, marks, false, chords, chords, upSung, keepCase), perLine);
apps/web/src/editor/sequencer/notation.ts:514:  const down = abcLines(staffMeasures(staffEvents(bass, total), STEPS_PER_BAR, key, new Map(), false, new Map(), chords, downSung, keepCase), perLine);
apps/web/src/layout/WaveformLane.tsx:38:  const songSeconds = totalBars > 0 ? (totalBars * 4 * 60) / bpm : durationSec;
```

### apps/models/services/_serving
```
apps/models/services/_serving/adapters/amt.py:36:BEATS_PER_BAR = 4
apps/models/services/_serving/adapters/amt.py:121:    end = total * BEATS_PER_BAR
apps/models/services/_serving/adapters/amt.py:130:        if int(beat // BEATS_PER_BAR) in keep:
apps/models/services/_serving/adapters/amt.py:167:        cuts = sorted({a, b} | {float(x) for x in range(int(a) + 1, int(b) + 1) if x % BEATS_PER_BAR == 0 and a < x < b})
apps/models/services/_serving/adapters/amt.py:199:        a, b = g0 * BEATS_PER_BAR, g1 * BEATS_PER_BAR
apps/models/services/_serving/adapters/amt.py:213:                    beat = round(x["beat"] * 4) / 4
apps/models/services/_serving/adapters/amt.py:217:                filled = len({int(x["beat"] // BEATS_PER_BAR) for x in new})
apps/models/services/_serving/adapters/amt.py:248:    gen = [n for n in melody if int(n["beat"] // BEATS_PER_BAR) not in keep]
apps/models/services/_serving/adapters/amt.py:257:        lo, hi = bar * BEATS_PER_BAR, (bar + width) * BEATS_PER_BAR
apps/models/services/_serving/adapters/amt.py:280:    lo = bar * BEATS_PER_BAR
apps/models/services/_serving/adapters/amt.py:281:    return {(round((x["beat"] - lo) * 4), x["midi"]) for x in notes if lo <= x["beat"] < lo + BEATS_PER_BAR}
apps/models/services/_serving/adapters/amt.py:299:        if not echo_used and (g - BEATS_PER_BAR) in copied:
apps/models/services/_serving/adapters/amt.py:311:    notes = [x for x in melody if int(x["beat"] // BEATS_PER_BAR) == last]
apps/models/services/_serving/adapters/amt.py:323:    filled = len({int(x["beat"] // BEATS_PER_BAR) for x in melody} & set(todo)) / len(todo)
apps/models/services/_serving/adapters/ace-layer.py:229:    bar = 4 * 60 / bpm
apps/models/services/_serving/adapters/ace-layer.py:274:    return max(MIN_SECONDS, MIN_WINDOW_BARS * 4 * 60 / bpm)
apps/models/services/_serving/adapters/ace-layer.py:279:    return end - start < MIN_WINDOW_BARS * 4 * 60 / bpm - 1e-3
```

### apps/models/services/amt
```
apps/models/services/amt/bench.py:24:from music import BEATS_PER_BAR, precedent_chords, precedent_notes  # noqa: E402
apps/models/services/amt/bench.py:33:    return tempo, notes, controls, spike.ticks(8 * BEATS_PER_BAR, tempo)
apps/models/services/amt/bench.py:60:        start = spike.ticks(2 * BEATS_PER_BAR, tempo)
apps/models/services/amt/bench.py:61:        prompt = spike.melody_events(notes, tempo, 2 * BEATS_PER_BAR)
apps/models/services/amt/bench.py:75:                start = spike.ticks(pb * BEATS_PER_BAR, tempo)
apps/models/services/amt/bench.py:76:                prompt = spike.melody_events(notes, tempo, pb * BEATS_PER_BAR)
apps/models/services/amt/copy_check.py:29:    return len({int(x["beat"] // 4) for x in melody} & set(todo)) / len(todo) * sum(score.values()) / 3
apps/models/services/amt/smoke_test.py:46:        kept = sorted((n["beat"], n["midi"]) for n in prompt if int(n["beat"] // 4) in keep)
apps/models/services/amt/smoke_test.py:48:            got = sorted((n["beat"], n["midi"]) for n in c["notes"] if int(n["beat"] // 4) in keep)
apps/models/services/amt/smoke_test.py:51:            written = {int(n["beat"] // 4) for n in c["notes"]} - set(keep)
apps/models/services/amt/smoke_test.py:52:            if any(n["beat"] * 4 != round(n["beat"] * 4) for n in c["notes"] if int(n["beat"] // 4) not in keep):
```

### apps/models/services/vocals/pipeline
```
apps/models/services/vocals/pipeline/sing.py:158:    for k, ph in enumerate(phrases(notes, bpm, bars * 4, rest_after=rest_after, section=what)):
apps/models/services/vocals/pipeline/sing.py:243:        tail = tail_beats(s["notes"], bars * 4, rest_after)
apps/models/services/vocals/pipeline/sing.py:337:    bar_s = 4 * 60.0 / p["bpm"]
apps/models/services/vocals/pipeline/sing.py:372:        seconds = item["bars"] * bar_s + (item["lead_beats"] + by_tag_tail[item["tag"]]) * bar_s / 4 + rp.END_RAMP_S
apps/models/services/vocals/pipeline/adlibs.py:74:                         "tail_beats": tail_beats(s["notes"], bars * 4, rest_after), "take": f"take_{seg}_{_slug(TRACK)}.wav"})
apps/models/services/vocals/pipeline/adlibs.py:136:    bar_s = 4 * 60.0 / p["bpm"]
apps/models/services/vocals/pipeline/adlibs.py:172:        seconds = s["bars"] * bar_s + s["tail_beats"] * bar_s / 4 + rp.END_RAMP_S
apps/models/services/vocals/pipeline/soulx.py:152:        ns.append({"bar": int(start // 4), "start": start, "end": start + float(n["duration"]), "beats": float(n["duration"]), "word": str(n.get("word
apps/models/services/vocals/pipeline/soulx.py:353:        """The section sung (mono, self.sr) at the song's tempo, every phrase placed at its time; bars * 4 beats +
apps/models/services/vocals/pipeline/soulx.py:367:        out = np.zeros(pre + int((bars * 4 * 60.0 / bpm + TAIL_S) * self.sr), dtype=np.float32)
apps/models/services/vocals/pipeline/soulx.py:368:        at_song = phrases(notes, bpm, bars * 4, rest_after=rest_after, section=section)
apps/models/services/vocals/pipeline/soulx.py:399:                by_tempo[sung] = phrases(notes, sung, bars * 4, rest_after=rest_after, section=section, song_bpm=bpm)
apps/models/services/vocals/pipeline/soulx.py:464:                nxt = (bars * 4 + float(rest_after)) * 60.0 / sung - p["start"]
```

### apps/models/services/hum
```
apps/models/services/hum/smoke_test.py:6:2. A synthetic hum (round three test, 4/4, steady "perfect" timing) in click mode, with its labelled tempo and
apps/models/services/hum/smoke_test.py:77:        if s["meter"] == "4/4" and s["timing"] == "perfect":
apps/models/services/hum/smoke_test.py:80:        raise SystemExit("no 4/4 perfect-timing clip in r3/test")
```

### ../casperaki_engine
```
Source/instruments/TransitionSample.h:82:      te::tempo::BarsAndBeats b = edit.tempoSequence.toBarsAndBeats (
Source/instruments/TransitionPattern.h:66:                te::BeatDuration::fromBeats(barsCount * 4)
Source/instruments/TonalInstrument.h:73:          edit.tempoSequence.toTime (te::BeatPosition::fromBeats (segmentBars->size () * 4))
Source/instruments/TonalInstrument.h:122:                          realNote.start += (barIndex * 4) + noteTime + (timeOffsetInSeconds / 60 * bpm); // add the bar/beat time to the note offset
Source/instruments/TonalInstrument.h:137:                          realNote.start += (barIndex * 4) + noteTime; // add the bar/beat time to the note offset
Source/instruments/TonalInstrument.h:183:                              realNote.start += (barIndex * 4) + noteStart; // add the bar/beat time to the note offset
Source/CasperakiEngine.cpp:369:        (int)(fmod(currentRelBeat.inBeats(), 4) * 8),
Source/CasperakiEngine.cpp:621:        edit->tempoSequence.toTime(te::BeatPosition::fromBeats(bar * 4 + step / 8.0)).inSeconds();
Source/CasperakiEngine.cpp:622:    //edit->tempoSequence.barsBeatsToTime(te::TempoSequence::BarsAndBeats{bar, step/8});
Source/instruments/Loop.h:76:        te::tempo::BarsAndBeats b = edit.tempoSequence.toBarsAndBeats (te::TimePosition::fromSeconds (audioFileLength    ));
Source/instruments/SequencerUtils.h:341:    while (time >= 4.0)
Source/instruments/SequencerUtils.h:604:        ret.add ({nextNote, (barIndex * 4) + time, noteDuration});
Source/instruments/SequencerUtils.h:653:        if (std::fmod(timeNote.start, 4.0) == 0.0)
Source/sequencer/Sequencer.cpp:436:        te::tempo::BarsAndBeats segBarsAndBeats = te::tempo::BarsAndBeats {segmentBars->size(), te::BeatDuration::fromBeats (0.0)};
Source/sequencer/Sequencer.cpp:440:                te::BeatDuration::fromBeats(edit.tempoSequence.toBeats (segBarsAndBeats).inBeats())};
```
