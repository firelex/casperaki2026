# Line takes: out-of-date lines, and re-singing only some lines

Owner request, 2026-12-11: "if a note gets changed in piano roll or score editor only invalidate the sung segment and
highlight those notes in grey", and "highlight a section in piano roll and score with a right-click to resing only that
section". On the approach: "the best approach would be to keep the original takes individually, not merge them into one
audio track so they can be cleanly replaced, but maybe splicing works, too."

## Why

A Sing of a song takes about three minutes and sings every line again. SoulX fumbles about one line in five at
random, so a full re-sing to fix one line can spoil lines the owner liked. Today any note change in a section makes the
whole section's take out of date: the voice drops out of the whole section and a stand-in piano plays it. The owner
wants to change a note, hear only that line go back to the piano, and re-sing just that line (or a few chosen lines).

## Goals

- A changed lead note makes only the sung line it is in out of date. The rest of the section keeps its voice.
- Out-of-date lines are shown grey (their notes) in the detail view's piano roll and score.
- Playback: an out-of-date line is silent in the take (lead and backing vocals), and the stand-in piano plays that
  line's notes only.
- Selecting a range in the piano roll or score and right-clicking offers "Re-sing these lines": SoulX sings only the
  lines the range touches, and they replace those lines in the take. Every version of the take (tight, loose, dry, the
  backing vocals) follows.
- Each sung line is kept as its own recording, so a line is replaced cleanly, never cut out of a finished mix.

## Non-goals

- No change to how a line is sung (tempo per line, word check, syllable check, sibilant cut, warm-up stay as they are).
- No partial re-sing for takes made before this feature (see Old takes).
- No re-singing of single words or notes: the line is the smallest unit (SoulX needs the phrase context).
- No change to the mix: re-singing a line keeps the section's level (memory rule: Sing never changes the mix).

## Anti-goals

- A re-sung line must not change any other line's singing (the owner liked those). The whole-section processing that
  runs after singing (tightening, backing voice conversion, the effects chain's riding and leveling) runs again on the
  rebuilt section, so the other lines may differ slightly (a fraction of a dB, a few milliseconds): accepted by the
  owner 2026-12-11 ("Yes, build as proposed"). Vocal effects on the other lines are therefore cut again from the new
  take, not carried over.
- No silent fallbacks: a request that cannot be honoured (an old take; tempo or chords changed so the whole section
  must be sung) fails with a plain message.
- A re-sing must not change a section the owner did not change (see Chorus reuse).

## Terms

- **Line**: a sung phrase as the vocals service sings it: notes grouped by `soulx.phrase_groups`
  (`apps/models/services/vocals/pipeline/soulx.py:45-58`): a new group at each 4-bar block or at a rest of a beat or
  more, run over the **sung** notes (`sungNotesOf` in `apps/brain/src/sing/plan.ts`, i.e. after the stress-lengths
  rule), not the written lane. This is the unit of staleness and of re-singing. (Lyric lines are 2 bars and differ;
  they are not used here.)
- **Line recording**: the audio of one sung line as placed in the section, after SoulX, the word/syllable retries, the
  last-note fit, the sibilant cut, the release and the stretch back to song tempo, **before** tightening, voice
  conversion (backings), formant shift, the effects chain and levels. Stored with its start sample in the section.

## Approaches considered

1. **Splice into the finished recording**: sing the chosen lines and cut them into the section's finished files (every
   version) at the rests around them. One recording per section as today, but each fix cuts into finished audio, and
   lines that overlap (a line may sing past the next one's start) cannot be separated cleanly.
2. **Patches on top**: each re-sung line its own small take, played over the old one with the old muted there. Nothing
   recorded is touched, but every reader of takes (effects, exports, stems, backing vocals, the Tight/Dry switches)
   must learn about patches, and repeated fixes pile up as layers.
3. **Line recordings, section rebuilt from them (chosen, owner's preference)**: keep every line's raw recording; the
   section recording is rebuilt from its lines (summed at their places, overlaps add), then tightening, backings,
   formant, chain and levels run on the rebuilt section as they do today. Re-singing a line replaces only its line
   recording and rebuilds. Downstream still sees one recording per section.

## Design

### Lines are shared knowledge

- `phrase_groups` is ported to TypeScript in `@casperaki/song-schema` (`sungLines(notes)`), exact same rule, with a
  shared test table run against both the Python and the TypeScript versions (fixed note lists and their expected
  groups) so they cannot drift.
- The brain sends each note's line index in the sing job input; the service uses it instead of grouping itself, and
  refuses a job whose line indexes disagree with its own grouping (fail loud).

### Storage

- The vocals service writes, per sung section, one raw file per line (`<seg>_line<k>.wav`, 24 kHz mono as SoulX gives
  it) plus its start sample, and lists them in `sing.json` (`takes[].lines: [{index, startSample, file, notes}]`).
- The brain stores each line recording like a take file (`BRAIN_VOCAL_TAKES_DIR/<sha>.flac`, lossless, since it is
  processed again) and records on the lead take artifact:
  `lines: [{index, startBeat, endBeat, fingerprint, uri: "vocal-take:<sha>.flac", sha256, startSample, sampleRate}]`
  where `fingerprint` hashes that line's sung notes (start, duration, midi, word, phonemes).
- The take artifact also records the job's lead gain (`gainDb`, from `storeTakes`' LUFS match) so a rebuild encodes
  at the same level.
- Chorus reuse: a reused section's take carries the same `lines` as its source. A re-sing applies to every section
  sharing the take whose notes for those lines are the same as the section re-sung; a sharing section that differs
  there (it was not changed) is split off first: it keeps its own take (the old line recordings, copied as a take of
  its own) and is not touched. (Builder check, my call, from the anti-goal.)

### Which lines are out of date

- The take's section fingerprint (`conditioning.hashes[0]`) changes meaning: it covers bpm and the section's bars with
  chords, and the lane **minus the lead notes' pitches, timing and words**. A change there (tempo, chords, other lane
  data) still makes the whole take out of date, as today.
- Per line: the current sung notes are grouped into lines. Old and new lines are matched by their place in time (the
  same first-note beat and the same notes' span), never by number, so a split or merge greys only the lines involved,
  not every later one. A line is out of date when no recorded line matches it or its fingerprint differs. (Builder
  check, my call.)
- A line's fingerprint covers its own sung notes **and what it is fitted against**: the start of the next line's first
  note, or for the section's last line the next section's first sung note (`rest_after`), since the last note is fitted
  and released against it (`fit_last_note`). Moving the next line's start greys this line too. The previous line's
  text (heard by the word check) does not count: it does not change the audio. (Builder check, my call.)
- Lines that are split, merged or new can be re-sung like any out-of-date line: the service sings them and rebuilds
  the section from them and the kept recordings whose lines still match. Shared helper in song-schema: `staleLines(song, take) -> number[]`, used by the brain (playback, Sing) and the
  web (grey notes).
- A take whose lines are all out of date behaves as a stale take does today.

### Playback

- `buildVocalClipsInsts` (`packages/engine-adapter/src/audio-clips.ts`): a take with out-of-date lines plays as
  `TimedAudioClip` windows around those lines (10 ms crossfades, as the vocal-fx replace patches do), for the lead and
  its backing vocals in that section. A line's silent window runs from its first note's start (minus its lead rest) to
  the next fresh line's start.
- The stand-in piano (`packages/arrangement/src/edits/vocal-piano.ts`) plays the notes of out-of-date lines only, in
  sections whose take is otherwise fresh; whole sections as today when the take is stale or missing.
- Vocal effects whose moment lies in an out-of-date line do not play.

### The detail view

- Piano roll and score: notes of out-of-date lines are drawn grey (piano roll: grey fill; score: grey note heads and
  words). A line above the view says "N lines changed since they were sung — select them and right-click to re-sing".
- Right-click on a selection (piano roll ruler/note area, or a drag-selected range in the score) opens a menu with
  "Re-sing these lines (K)" where K is the number of lines the range touches. Also offered without a selection when
  out-of-date lines exist: "Re-sing the changed lines (N)".
- Busy and errors as the other detail-view edits (the menu item disabled while a task runs on the song).

### Re-singing lines

- A Sing task option `lines: {section: string, indexes: number[]}[]` (sections as today; a section with `lines`
  re-sings only those).
- Brain: refuses (409, plain message) when the section's take has no `lines` (old take), or when the section
  fingerprint is stale (the whole section must be sung: tempo or chords changed). Sends the job the section's sung
  notes with line indexes, which lines to sing, the kept line recordings (paths) of the other lines, the singer,
  `tighten`, `formant_semitones`, the backings, and `gainDb`.
- Service, new stage `relines` (or `sing` with `only_lines`): sings only the chosen lines (same per-line code path,
  including retries and the sibilant cut), then rebuilds the section from all line recordings (kept + new), then runs
  the existing tightening, backings, formant, chain and levels; writes the same files as a full sing plus the new line
  files.
- Brain: stores the new line files and the rebuilt take files, encodes with the take's recorded `gainDb` (no new LUFS
  match), replaces the take artifact (new `lines`, new output and variants) for the section and every section reusing
  it, updates `sungAs` for those sections.
- Vocal effects: the section's effects are made again from the new take as after a Sing (their audio was cut from
  the old take, whose level and timing may move a little): the same moments and effects are re-cut for lines not
  re-sung; on re-sung lines today's rule applies (approved ones stay, others chosen again by Add vocal FX where the
  genre adds effects automatically).

### Backing vocals and drop chops

- A lines re-sing rebuilds the backing vocals from the rebuilt lead and the backing lanes as they are now, with the
  octave choice made as Sing makes it today (`backingShift`). Backing takes keep their whole-take staleness (a change
  to a backing lane greys the backing, not lines); a lines re-sing of that section refreshes them.
- In genres with drops, the drop's vocal chops are cut again from the rebuilt chorus (`makeDropChops`), as after Sing.
  (Builder check, my call.)

### Old takes

- A take without `lines` cannot be partly re-sung: the menu item says "Sung before line takes: sing this section once
  to re-sing single lines", and the brain refuses the same way. Its staleness stays whole-section.

## Constraints

- Owner rules: no fallbacks; Sing never changes the mix; lines play to their end or are shortened, never faded; the
  shared tree (never leave changes staged); the vocals service must be restarted after pipeline changes; deploy via
  `deploy.sh` by the owner.
- Takes are frozen phonemes (sungMelody/sungAs): a re-sung line uses the current sung notes for that line.

## Left to the builder

- Exact file and option names, and how the shared line-grouping test table is stored.
- The grey colours and the menu's wording beyond the strings above.
- Whether the rebuilt section reuses `Singer` internals or a new small module for assembly.
