// Add vocal FX: the sung lines of a song and the check of a moment against the melody
// (docs/superpowers/specs/2026-11-29-vocal-fx-design.md §4). Pure, and free of node built-ins: the brain chooses the
// moments with it (apps/brain/src/vocalFx/moments.ts, which re-exports all of this) and the web app's Add vocal effect
// menu checks a moment the person points at with the very same rules (the browser imports this file as
// '@casperaki/song-schema/vocal-fx-moments').
//
// Beats are counted from the section start, as SungNote does. Note indices (firstNote, lastNote) are indices into the
// line's notes. A word effect covers all the notes of one word; a line effect (telephone, underwater, hard tune) covers
// the whole line. The vocals service (apps/models/services/vocals/pipeline/fx.py) fails the whole task on a moment it cannot
// render. Checked here first, allowing for the service moving a word's start by its onset search: a replace effect's
// span (with its crossfade handle) must start inside the take; a tape stop's word must still hold the half beat it
// slows; a word stutter's first note must hold its slices and its word be played at most twice as fast; an echo's copy
// and a reverb throw must fit the gap after their line; a lead-in stutter's beat (which may lie in the section before)
// must be silent; two replace spans of a section must leave room for both crossfades. Other refusals of the service (a
// silent span, notes that do not match the take) depend on the audio and are not checked. The add-on's numbers
// (owner 2026-11-29) are mirrored from fx.py below, each named after its fx.py constant: change both together.
//
// The alternatives plan's two effects (docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md): a syllable delay
// (the delay throw's echoes of the line's last word's last note alone; its moment is that note: firstNote = lastNote)
// and a reverb bloom (a wet-only big reverb rising over whole words, its tail faded to silence before the next sung
// note).
//
// Every end and gap is measured from where the voice really stops (Line.sungEnds, sung.ts): SoulX sings a phrase's
// last note up to a beat past its written end.
//
// Rap (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R2): a rap take's words, lined up with its audio (rapWords),
// are lines too (rapLinesOf), each word one "note" with no pitch, marked `rap`. A moment on a rap line is marked `rap`
// (a section may have a sung line and a rap line of one index: sameLine tells them apart). Gaps and the silence before
// a word are measured on the moment's own track; the rap takes only the effects that need no pitch and no syllable
// notes (RAP_EFFECTS).
//
// The rap's own effects (Task R3; RAP_ONLY_EFFECTS, refused on a sung line): a rhyme stack on a rap line's last word, a
// low double on any rapped word, and a beat repeat over the last half bar of a rap section (BEAT_REPEAT_BEATS, on the
// grid: from the first word starting in it to its line's end, its span the half bar exactly).
//
// The dropout (Task R4, mode band): no audio of its own; the engine adapter lowers every lane but the vocal ones from the
// word's sung onset to the next section's start (dropoutSpanSec). On a sung or a rapped word; it overlaps no vocal
// effect (it is on the band), only another dropout.

import { ACE_LAYER_KIND, aceInstrumentOfTrack } from './ace-layer.js';
import { artifactOutput } from './artifact-output.js';
import { sectionTypeOfSegment, type SongSectionType } from './section-types.js';
import { sungEnds } from './sung-ends.js';
import { sungMelodyOfSong, type SungNote } from './sung-melody.js';
import type { Song } from './schemas/song.js';
import type { AIArtifact } from './schemas/ai-artifact.js';
import { z } from 'zod';

import { FX_XFADE_SEC, isOldStutter, isRapFx, VOCAL_FX_EFFECTS, VOCAL_FX_MODE, vocalFxOf, vocalFxTakeOf, type VocalFxEffect, type VocalFxMode } from './vocal-fx.js';

/** The delay Sing gives every take (ms): a take's audio starts this long after its section (the brain's singTask.ts
 *  re-exports it). A vocal-fx patch's seconds are take seconds: the score's plus this. */
export const TAKE_DELAY_MS = 6;

/** Where a take's audio starts after its section, in seconds: a sung take TAKE_DELAY_MS late, a rap take (ACE-Step's
 *  own audio, its words lined up on it) on the section start. */
export const lineTakeDelaySec = (line: Pick<Line, 'rap'>): number => (line.rap !== undefined ? 0 : TAKE_DELAY_MS / 1000);

/** The effects a rap line takes (owner's ruling, rap FX plan Task R2): those that need neither the sung melody's
 *  pitch (hard tune) nor its syllables' notes (the syllable delay, the in-word stutter), and not the title's reverb
 *  bloom. */
export const RAP_EFFECTS: readonly VocalFxEffect[] = ['delayThrow', 'echo', 'reverbThrow', 'tapeStop', 'telephone', 'underwater', 'reverseSwell', 'stutter', 'pingPongStutter', 'rhymeStack', 'lowDouble', 'beatRepeat', 'dropout'];

/** The rap's own effects (rap FX plan, Task R3; coordinator's ruling: rap only for now): refused on a sung line as a
 *  hard rule. */
export const RAP_ONLY_EFFECTS: readonly VocalFxEffect[] = ['rhymeStack', 'lowDouble', 'beatRepeat'];

/** Mirrors fx.py RHYME_STACK_COPIES: the later of the rhyme stack's two copies starts this long after the word (seconds),
 *  so its patch runs this long past the word. */
export const RHYME_STACK_LATEST_SEC = 0.02;
/** The rhyme stack and the low double (both WORLD resyntheses: fx.py _world_analysis) need a word sung for at least this
 *  long after where the service may find its start (ONSET_LATE_SEC): enough for WORLD to find its pitch (review fix
 *  round 1: one hard rule for both). Seconds. */
export const WORLD_MIN_WORD_SEC = 0.05;
/** Mirrors fx.py BEAT_REPEAT_BEATS: a beat repeat fills the last half bar of its section (beats). */
export const BEAT_REPEAT_BEATS = 2;

/** wav2vec2's alignment ends a word at its last letter's frames, and CTC output is "peaky": the ends come early (a word
 *  scored 0.016 ends at 14.04 s with the next word at 14.06 s; R1's word table). Where a rap word's voice stops, for
 *  the gap rules, is its aligned end plus this much (seconds), but never after the next word's start. */
export const RAP_WORD_END_PAD_SEC = 0.15;
/** A dropout's word ends at least this many beats before the next section (the plan's rule, Task R4): the band's
 *  silence is heard after it. */
export const DROPOUT_GAP_BEATS = 0.5;
/** The fade of a dropout at each side (seconds): the band ramps down over the last DROPOUT_FADE_SEC before the word, and
 *  back up over the last DROPOUT_FADE_SEC before the next section, full again on its downbeat. */
export const DROPOUT_FADE_SEC = 0.01;
/** The engine's block (apps/web/wasm/engine/src/audio/Render.h: blockSize 128 frames at sampleRate 44100, the WASM
 *  player's too): a lane's automation gain is evaluated once per block, at its start. A dropout is full again one block
 *  before the next section (the engine adapter's dropouts.ts), so it lasts at least DROPOUT_FADE_SEC plus a block
 *  (dropoutRules). Change these with the engine. */
export const ENGINE_BLOCK_FRAMES = 128;
export const ENGINE_SAMPLE_RATE = 44100;
export const ENGINE_BLOCK_SEC = ENGINE_BLOCK_FRAMES / ENGINE_SAMPLE_RATE;

/** A note of a line: a sung note (with its pitch, `midi`), or a rapped word (no pitch). */
export type LineNote = { start: number; duration: number; midi?: number | undefined; word?: string | undefined };

/** A sung line: a run of notes of one section, split where the gap after a note is at least 1 beat (the rule of
 *  `endOfPhrase` in sung-melody.ts). `index` counts the section's lines from 0; `sectionBeats` is the section's length, `sectionStart` the beats of the
 *  song before it (every bar is 4 beats). `sungEnds[i]` is the beat where the voice stops singing `notes[i]` (sung.ts:
 *  at or after its written end). A rap line (rapLinesOf) has `rap`: its take's artifact id and length in seconds; its
 *  `index` is its lyric line, and each of its notes is one word, without pitch; `rap.rollsIntoChorus` tells whether its
 *  section is a verse followed by a pre-chorus or a chorus. */
export type Line = {
  segment: string;
  index: number;
  notes: LineNote[];
  sungEnds: number[];
  text: string;
  sectionBeats: number;
  sectionStart: number;
  /** A rap line: its take's id and length, and whether its section is a verse followed by a pre-chorus or a chorus
   *  (where a beat repeat belongs: its rule of taste). */
  rap?: { takeId: string; takeSec: number; rollsIntoChorus: boolean };
  /** The section after the line's (its name and type, undefined when it cannot be told), null for the song's last:
   *  where a dropout runs to (Task R4). linesOf and rapLinesOf always set it; a line made without it cannot take a
   *  dropout (melodyRules says so). */
  nextSection?: { segment: string; type: SongSectionType | undefined } | null;
};

export type Candidate = {
  segment: string;
  /** The line's index in its section (Line.index). */
  line: number;
  /** Indices into the line's notes: the word's notes, or the whole line for a line effect. */
  firstNote: number;
  lastNote: number;
  effect: VocalFxEffect;
  /** One short sentence, shown in the list. */
  reason: string;
  source: 'melody' | 'lyrics';
  /** How strong a melody moment is (higher first); lyric cues carry 0 and rank in the model's order. */
  strength: number;
  /** echo only: how many of the line's last words it copies (1 to MAX_ECHO_WORDS). On a candidate it is the most it
   *  may copy; chooseMoments sets it to the most that fit the gap (echoWordsThatFit). */
  echoWords?: number;
  /** On a rap line (Line.rap); absent on a sung line. */
  rap?: true;
};

/** Whether `l` is the line a moment names: its section, its index, and its track (rap or sung). */
export const sameLine = (l: Pick<Line, 'segment' | 'index' | 'rap'>, c: Pick<Candidate, 'segment' | 'line' | 'rap'>): boolean =>
  l.segment === c.segment && l.index === c.line && (l.rap !== undefined) === (c.rap === true);

/** Whether a line is on the track of a moment (rap or sung). */
export const onTrackOf = (l: Pick<Line, 'rap'>, c: Pick<Candidate, 'rap'>): boolean => (l.rap !== undefined) === (c.rap === true);

/** Whether two lines are on one track (both rap, or both sung). */
const sameTrack = (a: Pick<Line, 'rap'>, b: Pick<Line, 'rap'>): boolean => (a.rap !== undefined) === (b.rap !== undefined);

/** A moment already in the song that a new run keeps (approved and playing: owner 2026-11-29), as a candidate on its
 *  line (fixedMoment), with its artifact's id. chooseMoments counts it as chosen. */
export type FixedMoment = Candidate & { id: string };

/** A word of a line: its text (syllables joined) and its notes. */
export type Word = { text: string; firstNote: number; lastNote: number };

const EPS = 1e-6;
const BEATS_PER_BAR = 4;
/** Effects that cover a whole line; every other effect covers one word. Hard tune is heard most where the pitch
 *  changes (it jumps from note to note at once): it covers a line, and is suggested on lines whose melody moves. */
export const LINE_EFFECTS: readonly VocalFxEffect[] = ['telephone', 'underwater', 'hardTune'];

/** hardTune: a line needs at least this many pitch changes (a note on another pitch than the note before it). */
export const MIN_PITCH_CHANGES = 2;

/** The effects no run suggests any more (owner 2026-11-29): the in-word stutter ("never makes any impact"). It stays
 *  an effect: the ones already in songs keep parsing and playing, and an approved one is kept by later runs (fitsMelody
 *  still checks them). Hard tune, retired while it degraded the voice, is suggested again since its WORLD rebuild
 *  (fx.py hard_tune, owner 2026-11-29). */
export const RETIRED_EFFECTS: readonly VocalFxEffect[] = ['wordStutter'];
/** The effects the rules and the language model may suggest: every effect but the retired ones (band stop was dropped
 *  from the effects altogether, owner 2026-11-29). */
export const SUGGESTED_EFFECTS: readonly VocalFxEffect[] = VOCAL_FX_EFFECTS.filter((e) => !RETIRED_EFFECTS.includes(e));

/** delayThrow, echo, reverbThrow and tapeStop: the gap after the line's last word; stutter: the gap before its word.
 *  In beats. */
export const THROW_GAP_BEATS = 1;
/** delayThrow and reverbThrow on a rap line (coordinator's ruling, rap FX plan Task R2): rap lines run into each other,
 *  so a throw there needs only this much gap after the word's (padded) end as its taste rule; its wet tail rings on
 *  under the next rap line, as is normal in rap mixing. The echo (it needs real space) and the tape stop keep
 *  THROW_GAP_BEATS. In beats. */
export const RAP_THROW_GAP_BEATS = 0.5;
export const STUTTER_GAP_BEATS = 1;
/** tapeStop: the least length of the word (the service slows its last half beat, which then lasts a whole beat: half
 *  a beat past the word's end). */
export const TAPE_STOP_SOURCE_BEATS = 0.5;
/** reverseSwell: the swell rises over this many beats (half a bar) before the word, which starts on a bar's first
 *  beat (fx.py SWELL_BEATS, owner 2026-11-29). */
export const SWELL_BEATS = 2;
/** Mirrors fx.py ECHO_TAIL_S (owner 2026-11-29: 1.2 s): an echo's patch is its copied words plus this tail, moved
 *  whole 1/8 notes later into the gap. The copy must end by the gap's end; the tail may ring on under the next line,
 *  at most ECHO_TAIL_SEC past the gap's end (coordinator's ruling 2026-11-29). */
export const ECHO_TAIL_SEC = 1.2;
/** The sample rounding of a patch's length (fx.py allows half a sample; this is the brain's margin for it). */
export const PATCH_ROUNDING_SEC = 0.001;
export const MAX_ECHO_WORDS = 3;
/** Mirrors fx.py REVERB_THROW_OVERHANG_S (owner 2026-11-29): a reverb throw rings on this long past the gap's end,
 *  under the next line. */
export const REVERB_THROW_OVERHANG_SEC = 2.0;
/** fx.py ONSET_LEAD_S, for the stutter tempo limits below (ONSET_LEAD_SEC is the same, defined with the onset search). */
const ONSET_LEAD_SEC_FX = 0.03;
/** Mirrors fx.py STUTTER_SLICE_S and the 1/16 grid (owner 2026-11-29): each stutter slice is STUTTER_SLICE_SEC of the
 *  word's start, repeated every 1/16 note. */
export const STUTTER_SLICE_SEC = 0.06;
export const SIXTEENTH_BEATS = 0.25;
/** fx.py stutter raises where a 1/16 note is shorter than a slice (over 250 bpm); fx.py word_stutter's last slice runs
 *  into the word where a 1/16 note is shorter than ONSET_LEAD_SEC + STUTTER_SLICE_SEC (over 166 bpm). The tempos
 *  above which each stutter is refused. */
export const STUTTER_MAX_BPM = 60 / (STUTTER_SLICE_SEC / SIXTEENTH_BEATS);
export const WORD_STUTTER_MAX_BPM = 60 / ((ONSET_LEAD_SEC_FX + STUTTER_SLICE_SEC) / SIXTEENTH_BEATS);
/** Mirror fx.py WORD_STUTTER_REPEATS, WORD_STUTTER_SHORT_REPEATS, WORD_STUTTER_SHORT_BEATS and
 *  WORD_STUTTER_MAX_FACTOR: a word stutter repeats its first slice 3 times (2 when the first note is under 3/4 of a
 *  beat), one per 1/16 note, then plays the whole word in the time left, at most 2 times faster. */
export const WORD_STUTTER_REPEATS = 3;
export const WORD_STUTTER_SHORT_REPEATS = 2;
export const WORD_STUTTER_SHORT_BEATS = 0.75;
export const WORD_STUTTER_MAX_FACTOR = 2;
/** wordStutter's shape (spec): a word of 2 or more syllables, or one of 1 syllable sung for at least a beat, whose
 *  first note is at least half a beat long. */
export const WORD_STUTTER_ONE_SYLLABLE_BEATS = 1;
export const WORD_STUTTER_FIRST_NOTE_BEATS = 0.5;

/** Mirrors fx.py ONSET_SEARCH_S and ONSET_LEAD_S (apps/models/services/vocals/pipeline/fx.py): the service looks for
 *  each word's start up to ONSET_SEARCH_SEC either side of the score and starts the span ONSET_LEAD_SEC before the
 *  onset found. */
export const ONSET_SEARCH_SEC = 0.08;
export const ONSET_LEAD_SEC = ONSET_LEAD_SEC_FX;
/** A span may start this much earlier than the score. */
export const ONSET_SLACK_SEC = ONSET_SEARCH_SEC + ONSET_LEAD_SEC;
/** ...and this much later. */
export const ONSET_LATE_SEC = ONSET_SEARCH_SEC - ONSET_LEAD_SEC;
/** Mirrors soulx.py RELEASE_SEC (apps/models/services/vocals/pipeline/soulx.py), copied by fx.py TAPE_STOP_RELEASE_S:
 *  every phrase's last sound (a final "s", its hiss) runs on this long after its score ends, so a tape stop's patch
 *  (silent at its end) runs at least this long past the word's sung end. */
export const RELEASE_SEC = 0.3;
/** Mirrors fx.py HARD_TUNE_REACH_S: a hard tune locks a voiced frame up to this far from the nearest written note (in
 *  time) to that note; past it the voice stays as sung. */
export const HARD_TUNE_REACH_SEC = 0.75;
/** Mirrors soulx.py TAIL_S: every take lasts its section plus this long (room for a last phrase's release). A replace
 *  span with its crossfade handle must end inside the take (fx.py _bounds). */
export const TAKE_TAIL_SEC = 2.0;
/** Mirrors fx.py DELAY_BEATS and DELAY_REPEATS: a delay throw's echoes repeat every dotted 1/8 note, this many times,
 *  so its patch ends DELAY_REPEATS x DELAY_BEATS after the word's end. */
export const DELAY_BEATS = 0.75;
export const DELAY_REPEATS = 4;
/** Mirrors fx.py BLOOM_MIN_TAIL_S: a reverb bloom fades its tail out between its words' sung end and the next sung note
 *  (or the gap's end), and needs at least this long for it (seconds). */
export const REVERB_BLOOM_MIN_TAIL_SEC = 0.1;
/** Two replace effects of a section must be this far apart in score time: two crossfades, plus the onset slack. */
export const MIN_REPLACE_GAP_SEC = 2 * FX_XFADE_SEC + ONSET_SLACK_SEC;

const end = (n: LineNote) => n.start + n.duration;
/** The pitch changes of notes first..last of a line: each note on another pitch than the one before it. Errors name a
 *  note without pitch (a rapped word). */
export const pitchChanges = (line: Pick<Line, 'notes'>, first: number, last: number): number => {
  const midi = (i: number) => {
    const m = line.notes[i]!.midi;
    if (m === undefined) throw new Error(`pitchChanges: the note at beat ${line.notes[i]!.start} has no pitch (a rapped word)`);
    return m;
  };
  return line.notes.slice(first + 1, last + 1).filter((_, i) => midi(first + 1 + i) !== midi(first + i)).length;
};
/**
 * Where a hard tune's span ends (beats from the section start; owner 2026-11-29: the phrase ends are locked too, so the
 * span runs past the line's last note through SoulX's sung extension and its release): the last note's sung end plus
 * RELEASE_SEC, but no later than (a) MIN_REPLACE_GAP_SEC before the next sung note of the song (a replace effect there
 * may start ONSET_SLACK_SEC early, and both spans keep their crossfade handles), (b) the take's end (its section plus
 * TAKE_TAIL_SEC) less the crossfade handle (fx.py _bounds), and (c) HARD_TUNE_REACH_SEC past the last note's written
 * end (fx.py locks nothing further from a note). It never ends before the voice stops singing the line (the notes sent
 * end there, and fx.py refuses notes past the span): when the next note leaves less room, the span ends at the sung end,
 * as before. The notes sent stay the line's notes (each ending at its sung end). Errors as sungEnd.
 */
export function hardTuneEnd(line: Line, lines: readonly Line[], bpm: number): number {
  if (!(bpm > 0)) throw new Error(`hardTuneEnd: the tempo must be positive, got ${bpm}`);
  const beatsOf = (sec: number) => (sec * bpm) / 60;
  const last = line.notes.length - 1;
  const sung = sungEnd(line, last);
  const lastStart = line.sectionStart + line.notes[last]!.start;
  const nextNote = songNotes(lines, line).filter((x) => x.start > lastStart + EPS).reduce<number | undefined>((m, x) => (m === undefined || x.start < m ? x.start : m), undefined);
  const caps = [
    sung + beatsOf(RELEASE_SEC),
    line.sectionBeats + beatsOf(TAKE_TAIL_SEC - FX_XFADE_SEC),
    end(line.notes[last]!) + beatsOf(HARD_TUNE_REACH_SEC),
    ...(nextNote !== undefined ? [nextNote - line.sectionStart - beatsOf(MIN_REPLACE_GAP_SEC)] : []),
  ];
  return Math.max(sung, Math.min(...caps));
}

/** Where the voice stops singing the line's note i. */
const sungEnd = (line: Pick<Line, 'notes' | 'sungEnds'>, i: number): number => {
  const e = line.sungEnds[i];
  if (e === undefined || line.sungEnds.length !== line.notes.length) throw new Error(`Add vocal FX: the line has ${line.notes.length} notes but ${line.sungEnds.length} sung ends`);
  return e;
};

/** Whether a tape stop's word is long enough: the half beat it slows, even when the service finds the word's start
 *  ONSET_LATE_SEC late. */
export function tapeStopWordFits(lengthBeats: number, bpm: number): boolean {
  return lengthBeats * (60 / bpm) >= TAPE_STOP_SOURCE_BEATS * (60 / bpm) + ONSET_LATE_SEC - EPS;
}

/** The words of a line, by the fullWord convention ("Wal-" + "King" → "Walking"). A word still open at the line's end
 *  (its last syllable never sung) ends there. */
export function lineWords(line: Pick<Line, 'notes'>): Word[] {
  const out: Word[] = [];
  let text = '';
  let first = -1;
  line.notes.forEach((note, i) => {
    const w = note.word;
    if (w === undefined) throw new Error(`lineWords: the note at beat ${note.start} has no word`);
    const syllable = text ? w.charAt(0).toLowerCase() + w.slice(1) : w;
    if (first < 0) first = i;
    if (syllable.endsWith('-') && i < line.notes.length - 1) {
      text += syllable.slice(0, -1);
      return;
    }
    out.push({ text: text + syllable.replace(/-$/u, ''), firstNote: first, lastNote: i });
    text = '';
    first = -1;
  });
  return out;
}

/** The section after the song's section `i` (Line.nextSection), null after the last. */
function nextSectionOf(song: Song, i: number): { segment: string; type: SongSectionType | undefined } | null {
  const next = song.songStructure[i + 1];
  return next === undefined ? null : { segment: next.name, type: sectionTypeOfSegment(song, next.name) };
}

/** The sung lines of the song, in song order (sections without a sung melody have none). Errors name a note without
 *  a word: effects are chosen on sung words. */
export function linesOf(song: Song): Line[] {
  const melody = sungMelodyOfSong(song);
  const structure = song.songStructure;
  const sortedOf = (name: string) => [...(melody[name] ?? [])].sort((a, b) => a.start - b.start);
  // Beats from a section's end to the next sung note of the song, null when none follows: what Sing sends the singer
  // (plan.ts restAfterOf). A section Sing sang once for several places takes the least rest over them; this one may
  // be longer, which only places the sung end later (never inside the voice).
  const restAfterOf = (i: number): number | null => {
    let beats = 0;
    for (const next of structure.slice(i + 1)) {
      const first = sortedOf(next.name)[0];
      if (first) return beats + first.start;
      beats += next.bars.length * BEATS_PER_BAR;
    }
    return null;
  };
  const out: Line[] = [];
  let sectionStart = 0;
  structure.forEach((section, si) => {
    const start = sectionStart;
    const sectionBeats = section.bars.length * BEATS_PER_BAR;
    sectionStart += sectionBeats;
    if (!melody[section.name]) return;
    const nextSection = nextSectionOf(song, si);
    const sorted = sortedOf(section.name);
    for (const n of sorted) {
      if (n.word === undefined) throw new Error(`Add vocal FX: ${section.name}: the sung note at beat ${n.start} has no word (write the lyrics and sing the section first)`);
    }
    const sung = sungEnds(sorted, sectionBeats, restAfterOf(si));
    let run: SungNote[] = [];
    let runEnds: number[] = [];
    const flush = () => {
      const index = out.filter((l) => l.segment === section.name).length;
      out.push({ segment: section.name, index, notes: run, sungEnds: runEnds, text: lineWords({ notes: run }).map((w) => w.text).join(' '), sectionBeats, sectionStart: start, nextSection });
      run = [];
      runEnds = [];
    };
    sorted.forEach((n, i) => {
      run.push(n);
      runEnds.push(sung[i]!);
      const next = sorted[i + 1];
      if (next === undefined || next.start - end(n) >= 1 - EPS) flush();
    });
  });
  return out;
}

/** The rap lines of the song (rap FX plan, Task R2): from each section's rap take (an ace-step-conditioned clip on a
 *  rap track) that plays (`plays`: unmuted and fresh; the caller tells, since a take's freshness is hashed in node by
 *  isTakeFresh and in the browser by staleTakes) and has its words lined up (rapWords), one
 *  line per lyric line (`index`: its `line`), each word one note without pitch: its start and its aligned length in
 *  beats from the section start (the take starts on the section start: lineTakeDelaySec). A word's sung end is its
 *  aligned end plus RAP_WORD_END_PAD_SEC, but never after the next word of the take starts. A take without words yet
 *  has no lines. Errors name a section with two rap takes carrying words, and a take without its length. */
export function rapLinesOf(song: Song, plays: (take: AIArtifact) => boolean): Line[] {
  // only the playing takes: a muted or stale take (one superseded) never blocks the one that plays
  const takes = song.aiArtifacts.filter((a) => a.kind === ACE_LAYER_KIND && a.attachedTo.scope === 'segment' && a.attachedTo.instrument !== undefined && aceInstrumentOfTrack(a.attachedTo.instrument) === 'rap' && a.rapWords !== undefined && plays(a));
  const beatsOf = (sec: number) => (sec * song.bpm) / 60;
  const out: Line[] = [];
  let sectionStart = 0;
  for (const [si, section] of song.songStructure.entries()) {
    const start = sectionStart;
    const sectionBeats = section.bars.length * BEATS_PER_BAR;
    sectionStart += sectionBeats;
    const here = takes.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === section.name);
    if (here.length === 0) continue;
    if (here.length > 1) throw new Error(`Add vocal FX: ${section.name} has more than one playing rap take with its words lined up (${here.map((a) => a.id).join(', ')})`);
    const take = here[0]!;
    const takeSec = artifactOutput(take).durationSeconds;
    if (takeSec === undefined) throw new Error(`Add vocal FX: the rap take "${take.id}" has no durationSeconds`);
    const words = take.rapWords!;
    const byLine = new Map<number, { notes: LineNote[]; sungEnds: number[] }>();
    words.forEach((w, i) => {
      const next = words[i + 1];
      const stops = Math.min(w.endSec + RAP_WORD_END_PAD_SEC, next !== undefined ? Math.max(next.startSec, w.endSec) : Number.POSITIVE_INFINITY);
      const line = byLine.get(w.line) ?? byLine.set(w.line, { notes: [], sungEnds: [] }).get(w.line)!;
      line.notes.push({ start: beatsOf(w.startSec), duration: beatsOf(w.endSec - w.startSec), word: w.text });
      line.sungEnds.push(beatsOf(stops));
    });
    const nextSection = nextSectionOf(song, si);
    const nextType = nextSection?.type;
    const rollsIntoChorus = sectionTypeOfSegment(song, section.name) === 'verse' && (nextType === 'preChorus' || nextType === 'chorus');
    for (const [index, l] of byLine) {
      out.push({ segment: section.name, index, notes: l.notes, sungEnds: l.sungEnds, text: l.notes.map((x) => x.word!).join(' '), sectionBeats, sectionStart: start, rap: { takeId: take.id, takeSec, rollsIntoChorus }, nextSection });
    }
  }
  return out;
}

/** The sung lines (linesOf) and the rap lines of the playing rap takes (rapLinesOf, `plays`) of the song, in song
 *  order (by their first note; a sung line before a rap line starting with it). */
export function leadAndRapLinesOf(song: Song, plays: (take: AIArtifact) => boolean): Line[] {
  const at = (l: Line) => l.sectionStart + l.notes[0]!.start;
  return [...linesOf(song), ...rapLinesOf(song, plays)].sort((a, b) => at(a) - at(b));
}

function lineOf(c: Pick<Candidate, 'segment' | 'line' | 'rap'>, lines: readonly Line[]): Line {
  const line = lines.find((l) => sameLine(l, c));
  if (!line) throw new Error(`Add vocal FX: a moment names ${c.segment} ${c.rap ? 'rap ' : ''}line ${c.line}, which is not a ${c.rap ? 'rap' : 'sung'} line of the song`);
  return line;
}

/** The words the list shows: the word, the whole line for a line effect, an echo's copied words. */
export function momentWords(c: Candidate, lines: readonly Line[]): string {
  const line = lineOf(c, lines);
  if (LINE_EFFECTS.includes(c.effect)) return line.text;
  const words = lineWords(line);
  // a syllable delay's words are the whole word its note belongs to
  if (c.effect === 'syllableDelay') {
    const w = words.find((x) => x.firstNote <= c.lastNote && c.lastNote <= x.lastNote);
    if (!w) throw new Error(`Add vocal FX: note ${c.lastNote} of ${c.segment} line ${c.line} belongs to no word`);
    return w.text;
  }
  const from = c.effect === 'echo' ? echoFirstNote(c, words) : c.firstNote;
  return words
    .filter((w) => w.firstNote >= from && w.lastNote <= c.lastNote)
    .map((w) => w.text)
    .join(' ');
}

/** The first note of an echo's copied words: the last `echoWords` words of the line (fewer when the line has fewer). */
function echoFirstNote(c: Candidate, words: readonly Word[]): number {
  const n = echoBound(c);
  return words[Math.max(0, words.length - n)]!.firstNote;
}

/** An echo's word count (1 to MAX_ECHO_WORDS); errors name a candidate without one, or another effect with one. */
function echoBound(c: Candidate): number {
  if (c.effect !== 'echo') {
    if (c.echoWords !== undefined) throw new Error(`Add vocal FX: a ${c.effect} on ${c.segment} line ${c.line} carries echoWords, which only an echo has`);
    return 0;
  }
  const n = c.echoWords;
  if (n === undefined || !Number.isInteger(n) || n < 1 || n > MAX_ECHO_WORDS) throw new Error(`Add vocal FX: an echo on ${c.segment} line ${c.line} needs echoWords, a whole number from 1 to ${MAX_ECHO_WORDS}, got ${n}`);
  return n;
}

/** The notes of a line's section over all its lines on its track (the rap's words, or the sung notes): start and sung
 *  end. */
const sectionNotes = (line: Line, lines: readonly Line[]) =>
  lines.filter((l) => l.segment === line.segment && sameTrack(l, line)).flatMap((l) => l.notes.map((n, i) => ({ start: n.start, sungEnd: sungEnd(l, i) })));

/** Where the silence after the line's note i ends: the next note of the section, or the section end (an effect in
 *  the gap never runs into the next section). */
function gapEnd(line: Line, lines: readonly Line[], i: number): number {
  const notes = sectionNotes(line, lines);
  const next = notes.find((n) => n.start > line.notes[i]!.start + EPS);
  if (next) return next.start;
  // the section's last phrase may be sung on past the section end (sung.ts sungUntil: up to CODA_BEATS): its gap
  // never ends before the voice stops (fx.py reverb_throw refuses a gap ending before its word)
  return Math.max(line.sectionBeats, ...notes.map((n) => n.sungEnd));
}

/** Beats of silence after the voice stops singing the line's note i, to the next note of the section or to the section
 *  end. */
export const gapAfter = (line: Line, lines: readonly Line[], i: number): number => gapEnd(line, lines, i) - sungEnd(line, i);

/** The notes of every line on the track of `of` (rap or sung) in song time (beats from the song start): start and sung
 *  end. */
const songNotes = (lines: readonly Line[], of: Line) =>
  lines.filter((l) => sameTrack(l, of)).flatMap((l) => l.notes.map((n, i) => ({ segment: l.segment, start: l.sectionStart + n.start, sungEnd: l.sectionStart + sungEnd(l, i) })));

/** A word's sung length in beats: from its first note's start to where the voice stops its last note. */
export const sungLength = (line: Line, c: Pick<Candidate, 'firstNote' | 'lastNote'>) => sungEnd(line, c.lastNote) - line.notes[c.firstNote]!.start;

/** The beat (from the section start) where the copy of an echo of `count` of the line's last words ends at the latest
 *  (its ECHO_TAIL_SEC tail not counted): fx.py moves the copied words whole 1/8 notes later from their start as found
 *  (up to ONSET_SLACK_SEC before the score, which moves them furthest), the fewest that start them at or after the
 *  gap's start (the line's sung end). */
function echoEnd(line: Line, words: readonly Word[], count: number, bpm: number): number {
  const beatsOf = (sec: number) => (sec * bpm) / 60;
  const from = line.notes[words[words.length - count]!.firstNote]!.start - beatsOf(ONSET_SLACK_SEC);
  const end = sungEnd(line, line.notes.length - 1);
  const eighth = 0.5;
  const shift = eighth * Math.ceil((end - from) / eighth - 1e-9);
  return end + shift + beatsOf(PATCH_ROUNDING_SEC);
}

/** The most of the line's last words (up to the candidate's echoWords and the line's words) an echo on the line's last
 *  word can copy into the gap after the line, the copy ending by the gap's end (its tail rings on under the next
 *  line); 0 when not even one fits. */
export function echoWordsThatFit(c: Candidate, lines: readonly Line[], bpm: number): number {
  const line = lineOf(c, lines);
  const words = lineWords(line);
  const until = gapEnd(line, lines, line.notes.length - 1);
  for (let n = Math.min(echoBound(c), words.length); n >= 1; n--) if (echoEnd(line, words, n, bpm) <= until + EPS) return n;
  return 0;
}

/** The effects that carry gap params for the vocals service (fx.py GAP_PARAMS; gapParams): an echo, a reverb throw, a
 *  syllable delay and a reverb bloom. */
export const GAP_EFFECTS: ReadonlySet<VocalFxEffect> = new Set<VocalFxEffect>(['echo', 'reverbThrow', 'syllableDelay', 'reverbBloom']);

/** The gap params the vocals service needs (fx.py GAP_PARAMS), in beats from the section start: an echo's copied
 *  words' start, the gap's start (the line's sung end) and end; a reverb throw's, a syllable delay's and a reverb
 *  bloom's gap end (after their last note). Errors name an effect not in GAP_EFFECTS. */
export function gapParams(c: Candidate, lines: readonly Line[]): { wordsStart?: number; gapStart?: number; gapEnd: number } {
  if (!GAP_EFFECTS.has(c.effect)) throw new Error(`gapParams: a ${c.effect} has no gap params (only ${[...GAP_EFFECTS].join(', ')} have)`);
  const line = lineOf(c, lines);
  const last = line.notes.length - 1;
  if (c.effect === 'echo') return { wordsStart: line.notes[echoFirstNote(c, lineWords(line))]!.start, gapStart: sungEnd(line, last), gapEnd: gapEnd(line, lines, last) };
  if (c.effect === 'reverbThrow') return { gapEnd: gapEnd(line, lines, last) };
  return { gapEnd: gapEnd(line, lines, c.lastNote) };
}

/** How many of a syllable delay's DELAY_REPEATS echoes end by the gap's end (fx.py syllable_delay keeps only those):
 *  echo k ends k x DELAY_BEATS after the note's sung end, wherever the service finds the note's start. */
function syllableDelayEchoes(line: Line, lines: readonly Line[], c: Pick<Candidate, 'lastNote'>): number {
  const room = gapEnd(line, lines, c.lastNote) - sungEnd(line, c.lastNote);
  return Math.max(0, Math.min(DELAY_REPEATS, Math.floor(room / DELAY_BEATS + EPS)));
}

/** Why a word stutter's word is refused by fx.py word_stutter, or null: its first note must hold its slices (one per
 *  1/16 note) and the word, after them, is played at most WORD_STUTTER_MAX_FACTOR times faster. The service may find
 *  the word's start up to ONSET_LATE_SEC late (shorter) or ONSET_SLACK_SEC early (perhaps a long first note, so 3
 *  slices): both are checked where they are worst. Seconds. */
function wordStutterRefusal(firstSec: number, wordSec: number, beatSec: number): string | null {
  const step = SIXTEENTH_BEATS * beatSec;
  const at = (late: number): string | null => {
    const first = firstSec - late;
    const word = wordSec - late;
    const repeats = first < WORD_STUTTER_SHORT_BEATS * beatSec - EPS ? WORD_STUTTER_SHORT_REPEATS : WORD_STUTTER_REPEATS;
    const slices = repeats * step;
    if (first < Math.max(slices, STUTTER_SLICE_SEC) - EPS) return `a stutter's first note must hold its slices, and the first note of this word may last ${first.toFixed(3)} s, shorter than its ${repeats} slices of a 1/16 note (${slices.toFixed(3)} s)`;
    const left = word - slices;
    if (left * WORD_STUTTER_MAX_FACTOR < word - EPS) return `this word would be played ${left > 0 ? `${(word / left).toFixed(2)} times` : 'infinitely'} faster after its ${repeats} slices, over the limit ${WORD_STUTTER_MAX_FACTOR}`;
    return null;
  };
  // the latest start is the shortest; a start late enough to leave a first note of exactly 3/4 beat is the shortest
  // with 3 slices
  const threshold = firstSec - WORD_STUTTER_SHORT_BEATS * beatSec;
  const checks = [ONSET_LATE_SEC, ...(threshold >= -ONSET_SLACK_SEC - EPS && threshold <= ONSET_LATE_SEC + EPS ? [threshold] : [])];
  for (const late of checks) {
    const why = at(late);
    if (why !== null) return why;
  }
  return null;
}

/** One rule a moment fails: `hard` when the vocals service (fx.py) or the engine adapter could not render or play it
 *  (the span outside the take, a tempo over a stutter's limit, a word too short for a tape stop's slowing, an echo's
 *  copy past its gap, a moment before the song starts, a word stutter's slices and compression) or when the moment is
 *  not the shape its effect has (a line effect on a whole line, an echo, reverb throw or tape stop on a line's last
 *  word, a reverse swell into a line's first word on a downbeat); otherwise a rule of taste (owner 2026-11-29: the gap
 *  after a delay throw, an echo, a reverb throw or a tape stop, and before a lead-in stutter; a lead-in stutter's word
 *  shape), which a suggestion run keeps to and a placed moment only warns about. */
export type MelodyRule = { readonly why: string; readonly hard: boolean };

/**
 * Every rule the candidate fails, in the order they are checked, up to and including the first hard one (the rules
 * after it are not checked). Errors name a candidate that points at no line or notes of the song, an effect without a
 * rule, and an echo without its word count.
 */
export function melodyRules(c: Candidate, lines: readonly Line[], bpm: number): MelodyRule[] {
  if (!(bpm > 0)) throw new Error(`fitsMelody: the tempo must be positive, got ${bpm}`);
  echoBound(c);
  const line = lineOf(c, lines);
  const last = line.notes.length - 1;
  if (!Number.isInteger(c.firstNote) || !Number.isInteger(c.lastNote) || c.firstNote < 0 || c.lastNote > last || c.firstNote > c.lastNote) {
    throw new Error(`Add vocal FX: a moment on ${c.segment} line ${c.line} names notes ${c.firstNote}-${c.lastNote}, but the line has notes 0-${last}`);
  }
  const out: MelodyRule[] = [];
  const hard = (why: string): MelodyRule[] => {
    out.push({ why, hard: true });
    return out;
  };
  const soft = (why: string) => out.push({ why, hard: false });
  // a rap line takes only the effects that need no pitch and no syllable notes (owner's ruling, Task R2)
  if (line.rap !== undefined && !RAP_EFFECTS.includes(c.effect)) return hard(`a ${c.effect} needs the sung melody's notes and is not used on rap (rap takes ${RAP_EFFECTS.join(', ')})`);
  // ...and the rap's own effects go only on rap (Task R3)
  if (line.rap === undefined && RAP_ONLY_EFFECTS.includes(c.effect)) return hard(`a ${c.effect} is a rap effect and goes only on rap lines`);
  const first = line.notes[c.firstNote]!;
  const beatSec = 60 / bpm;
  if (c.effect === 'dropout') return dropoutRules(c, line, lines, beatSec, out);
  if (c.effect === 'beatRepeat') {
    // a rule of taste (fix round 1): it rolls a verse's rap into a pre-chorus or a chorus
    if (line.rap !== undefined && !line.rap.rollsIntoChorus) soft("a beat repeat belongs at the end of a verse's rap just before a pre-chorus or chorus");
    const why = beatRepeatRefusal(c, line, lines, beatSec);
    return why === null ? out : hard(why);
  }
  // the service may start a replace span ONSET_SLACK_SEC early, and its crossfade handle before that must lie in the take
  if (VOCAL_FX_MODE[c.effect] === 'replace' && first.start * beatSec < ONSET_SLACK_SEC + FX_XFADE_SEC - EPS) {
    return hard(`a ${c.effect} needs ${(ONSET_SLACK_SEC + FX_XFADE_SEC).toFixed(2)} s before its first word inside the section, and the word at beat ${first.start} has ${(first.start * beatSec).toFixed(3)} s`);
  }
  // ...and its end (a tape stop's run-on, a hard tune's span to hardTuneEnd included) with the handle after it too (a
  // section's last word, at a slow tempo)
  if (VOCAL_FX_MODE[c.effect] === 'replace') {
    const spanEnd = c.effect === 'hardTune' ? hardTuneEnd(line, lines, bpm) : sungEnd(line, c.lastNote) + (c.effect === 'tapeStop' ? tapeStopRunOn(bpm) : 0);
    // a sung take lasts its section plus TAKE_TAIL_SEC; a rap take as long as its audio
    const takeEnd = line.rap !== undefined ? line.rap.takeSec : line.sectionBeats * beatSec + TAKE_TAIL_SEC;
    const room = takeEnd - (spanEnd * beatSec + FX_XFADE_SEC);
    if (room < -EPS) return hard(`a ${c.effect} would run ${(-room).toFixed(3)} s past the end of the ${line.rap !== undefined ? `rap take (${line.rap.takeSec} s)` : `sung take (its section plus ${TAKE_TAIL_SEC} s)`}`);
  }
  if (LINE_EFFECTS.includes(c.effect)) {
    if (c.firstNote !== 0 || c.lastNote !== last) return hard(`${c.effect} covers a whole line, not notes ${c.firstNote}-${c.lastNote} of it`);
    if (c.effect !== 'hardTune') return out;
    const changes = pitchChanges(line, 0, last);
    if (changes < MIN_PITCH_CHANGES) return hard(`a hard tune is heard where the pitch changes, and needs a line with at least ${MIN_PITCH_CHANGES} changes; this one has ${changes}`);
    // the service may find the line's start ONSET_LATE_SEC late: the line must still last after it
    const length = sungLength(line, c);
    return length * beatSec > ONSET_LATE_SEC + EPS ? out : hard(`a hard tune needs a line sung for more than ${ONSET_LATE_SEC.toFixed(2)} s, and this one lasts ${(length * beatSec).toFixed(3)} s`);
  }
  const words = lineWords(line);
  if (c.effect === 'syllableDelay') {
    // the delay throw's echoes on the line's last word's last note only (owner 2026-11-30)
    if (c.firstNote !== last || c.lastNote !== last) return hard(`a syllable delay goes on the last note of a line (note ${last}), not notes ${c.firstNote}-${c.lastNote}`);
    if (words.at(-1)!.firstNote === last) return hard('a syllable delay needs a last word of at least 2 notes (a one-syllable word gets the whole-word delay throw)');
    // the service echoes the note from its start as found (no lead before it, so nothing of the syllable before), which
    // may be ONSET_SEARCH_SEC late
    const noteSec = sungLength(line, c) * beatSec;
    if (noteSec < ONSET_SLACK_SEC - EPS) return hard(`a syllable delay needs a last note sung for at least ${ONSET_SLACK_SEC.toFixed(2)} s (where the service may find its start), and this one lasts ${noteSec.toFixed(3)} s`);
    const after = gapAfter(line, lines, c.lastNote);
    if (after < THROW_GAP_BEATS - EPS) soft(`a syllable delay needs a gap of at least 1 beat after the word, and this one has ${after} beats after the voice stops`);
    // fx.py syllable_delay keeps the echoes that end by the gap's end, and refuses where not even the first does
    if (after < DELAY_BEATS + (PATCH_ROUNDING_SEC * bpm) / 60 - EPS) return hard(`a syllable delay's first echo ends ${DELAY_BEATS} beats after the voice stops, and must end by the next sung note; this one has ${after} beats`);
    return out;
  }
  if (c.effect === 'reverbBloom') {
    // whole words, rising over them, its tail faded to silence before the next sung note
    if (!words.some((w) => w.firstNote === c.firstNote) || !words.some((w) => w.lastNote === c.lastNote)) return hard(`a reverb bloom covers whole words, not notes ${c.firstNote}-${c.lastNote} of the line`);
    const tailSec = gapAfter(line, lines, c.lastNote) * beatSec;
    if (tailSec < REVERB_BLOOM_MIN_TAIL_SEC - EPS) return hard(`a reverb bloom fades its tail out before the next sung note and needs at least ${REVERB_BLOOM_MIN_TAIL_SEC} s for it after the words, and these have ${tailSec.toFixed(3)} s`);
    return out;
  }
  const wi = words.findIndex((w) => w.firstNote === c.firstNote && w.lastNote === c.lastNote);
  if (wi < 0) return hard(`${c.effect} covers one whole word, not notes ${c.firstNote}-${c.lastNote} of the line`);
  const isLineEnd = wi === words.length - 1;
  const lineEndGap = () => {
    const after = gapAfter(line, lines, c.lastNote);
    const rapThrow = line.rap !== undefined && (c.effect === 'delayThrow' || c.effect === 'reverbThrow');
    const need = rapThrow ? RAP_THROW_GAP_BEATS : THROW_GAP_BEATS;
    return after >= need - EPS ? null : `needs a gap of at least ${rapThrow ? 'half a beat' : '1 beat'} after the word, and this one has ${after} beats after the voice stops`;
  };
  switch (c.effect) {
    case 'stutter':
    case 'pingPongStutter': {
      // the ping-pong stutter (Task P) keeps the lead-in stutter's rules, its beat before the word included; its slices
      // are a 1/16 note long (fx.py ping_pong_stutter), so it has no tempo limit and its word-length rule uses them
      const name = c.effect === 'stutter' ? 'a lead-in stutter' : 'a ping-pong stutter';
      const syllables = c.lastNote - c.firstNote + 1;
      if (c.effect === 'stutter' && bpm > STUTTER_MAX_BPM + EPS) return hard(`a lead-in stutter needs a 1/16 note at least as long as its ${STUTTER_SLICE_SEC} s slice: at most ${STUTTER_MAX_BPM} bpm, and the song is at ${bpm}`);
      if (syllables > 2) soft(`${name} needs a word of 1 or 2 syllables, and this one has ${syllables}`);
      if (Math.abs(first.start * 2 - Math.round(first.start * 2)) > EPS) soft(`${name} needs a word starting on a beat or half beat, and this one starts at beat ${first.start}`);
      // its slices are cut from the word's start, which may be found ONSET_LATE_SEC late: the lead-in stutter's are
      // STUTTER_SLICE_SEC long, the ping-pong stutter's a 1/16 note (fx.py ping_pong_stutter)
      if (c.effect === 'stutter') {
        if (sungLength(line, c) * beatSec < STUTTER_SLICE_SEC + ONSET_LATE_SEC - EPS) soft(`${name} needs a word sung for at least ${(STUTTER_SLICE_SEC + ONSET_LATE_SEC).toFixed(2)} s, its slice`);
      } else {
        const slice = SIXTEENTH_BEATS * beatSec + ONSET_LATE_SEC;
        if (sungLength(line, c) * beatSec < slice - EPS) soft(`${name} needs a word sung for at least ${slice.toFixed(3)} s, its slice of a 1/16 note`);
      }
      // an add patch over the beat before the word, which may lie in the previous section (song time): that beat must
      // be silent in the takes, the sung extension included, even when the service starts it ONSET_SLACK_SEC early
      const word = line.sectionStart + first.start;
      const need = STUTTER_GAP_BEATS + (ONSET_SLACK_SEC * bpm) / 60;
      const prev = songNotes(lines, line)
        .filter((x) => x.start < word - EPS)
        .reduce<{ segment: string; sungEnd: number } | undefined>((m, x) => (m === undefined || x.sungEnd > m.sungEnd ? x : m), undefined);
      if (prev !== undefined && word - prev.sungEnd < need - EPS) {
        soft(`${name} needs a beat plus ${ONSET_SLACK_SEC.toFixed(2)} s without singing before the word, and this one has ${word - prev.sungEnd} beats after the voice stops${prev.segment !== line.segment ? ' (in the section before)' : ''}`);
      }
      if (word - need < -EPS) return hard(`${name} fills the beat before the word, and the word at beat ${first.start} of the song's first section leaves no beat before the song starts`);
      return out;
    }
    case 'wordStutter': {
      // retired (no run suggests it, nobody places it): its rules all stay hard
      if (bpm > WORD_STUTTER_MAX_BPM + EPS) return hard(`a stutter's slices must end before the next one starts: at most ${Math.floor(WORD_STUTTER_MAX_BPM)} bpm, and the song is at ${bpm}`);
      const syllables = line.notes.slice(c.firstNote, c.lastNote + 1).filter((x) => x.word !== '-').length;
      const length = sungLength(line, c);
      if (syllables < 2 && length < WORD_STUTTER_ONE_SYLLABLE_BEATS - EPS) return hard(`a stutter needs a word of at least 2 syllables, or one lasting at least a beat, and this one has 1 syllable sung for ${length} beats`);
      // the word's notes as sent to the service: the first ends where the voice stops singing it
      const firstLen = sungEnd(line, c.firstNote) - first.start;
      if (firstLen < WORD_STUTTER_FIRST_NOTE_BEATS - EPS) return hard(`a stutter needs a word whose first note lasts at least half a beat, and this one's lasts ${firstLen} beats`);
      const why = wordStutterRefusal(firstLen * beatSec, length * beatSec, beatSec);
      return why === null ? out : hard(why);
    }
    case 'delayThrow': {
      const gap = lineEndGap();
      if (gap !== null) soft(`a delay throw ${gap}`);
      return out;
    }
    case 'echo': {
      if (!isLineEnd) return hard('an echo goes on the last word of a line (it copies the line\'s last words into the gap after it)');
      const gap = lineEndGap();
      if (gap !== null) soft(`an echo ${gap}`);
      // fx.py refuses a copy that ends after the gap's end
      if (echoWordsThatFit({ ...c, echoWords: 1 }, lines, bpm) === 0) {
        const end = echoEnd(line, words, 1, bpm);
        return hard(`an echo of 1 word needs ${(end - sungEnd(line, c.lastNote)).toFixed(2)} beats after the voice stops for its copy (moved to the next 1/8 note), and the gap ends at beat ${gapEnd(line, lines, c.lastNote)}`);
      }
      return out;
    }
    case 'reverbThrow': {
      if (!isLineEnd) return hard('a reverb throw goes on the last word of a line');
      // fx.py reverb_throw refuses a gap that ends before the word does
      const after = gapAfter(line, lines, c.lastNote);
      if (after < -EPS) return hard(`a reverb throw rings on in the gap after the word, and the next note starts ${-after} beats before the voice stops`);
      const gap = lineEndGap();
      if (gap !== null) soft(`a reverb throw ${gap}`);
      return out;
    }
    case 'tapeStop': {
      if (!isLineEnd) return hard('a tape stop goes on the last word of a line');
      const gap = lineEndGap();
      if (gap !== null) soft(`a tape stop ${gap}`);
      // its patch runs half a beat (at least RELEASE_SEC) past the word: inside the gap
      const runOn = tapeStopRunOn(bpm);
      const after = gapAfter(line, lines, c.lastNote);
      if (gap === null && after < runOn - EPS) soft(`a tape stop runs ${runOn.toFixed(2)} beats past the word, and this one has ${after} beats after the voice stops`);
      // fx.py refuses a word shorter than the half beat it slows
      const length = sungLength(line, c);
      if (!tapeStopWordFits(length, bpm)) return hard(`a tape stop needs a word of at least half a beat plus ${ONSET_LATE_SEC.toFixed(2)} s, and this one is sung for ${length} beats`);
      return out;
    }
    case 'rhymeStack':
    case 'lowDouble': {
      // the rhyme stack on the line's last word: its rhyme (no gap needed, its copies play on top of the take)
      if (c.effect === 'rhymeStack' && !isLineEnd) return hard('a rhyme stack goes on the last word of a line (its rhyme)');
      // both are WORLD resyntheses of the word (fx.py _world_analysis): one length rule (fix round 1)
      const name = c.effect === 'rhymeStack' ? 'a rhyme stack' : 'a low double';
      const length = sungLength(line, c) * beatSec;
      if (length < ONSET_LATE_SEC + WORLD_MIN_WORD_SEC - EPS) return hard(`${name} needs a word sung for at least ${(ONSET_LATE_SEC + WORLD_MIN_WORD_SEC).toFixed(2)} s, and this one lasts ${length.toFixed(3)} s`);
      return out;
    }
    case 'reverseSwell':
      if (wi !== 0) return hard('a reverse swell rises into the first word of a line');
      if (Math.abs(first.start / 4 - Math.round(first.start / 4)) > EPS) return hard(`a reverse swell rises into a word on a bar's first beat, and this one starts at beat ${first.start}`);
      // it ends at the word's onset as found, which may be ONSET_SLACK_SEC early (extent)
      if (line.sectionStart + first.start - SWELL_BEATS - (ONSET_SLACK_SEC * bpm) / 60 < -EPS) return hard(`a reverse swell rises through the ${SWELL_BEATS} beats before the word, and the word at beat ${first.start} of the song's first section leaves no room before the song starts`);
      return out;
    default:
      throw new Error(`fitsMelody: no rule for the effect "${c.effect}"`);
  }
}

/** A dropout's rules (Task R4), onto `out`: on one whole word inside its section (hard), never in the song's last
 *  section (it runs to the next section's start: hard); and, as rules of taste, the next section a chorus, the word the
 *  last one before it (the line ending latest in the section, sung or rapped), ending at least DROPOUT_GAP_BEATS before
 *  it. Errors name a line made without its next section (Line.nextSection). */
function dropoutRules(c: Candidate, line: Line, lines: readonly Line[], beatSec: number, out: MelodyRule[]): MelodyRule[] {
  const hard = (why: string): MelodyRule[] => {
    out.push({ why, hard: true });
    return out;
  };
  const soft = (why: string) => out.push({ why, hard: false });
  if (line.nextSection === undefined) throw new Error(`Add vocal FX: ${line.segment} line ${line.index} does not say which section follows it, which a dropout needs (make the lines with linesOf or rapLinesOf)`);
  const words = lineWords(line);
  if (!words.some((w) => w.firstNote === c.firstNote && w.lastNote === c.lastNote)) return hard(`a dropout starts on one whole word, not notes ${c.firstNote}-${c.lastNote} of the line`);
  if (line.nextSection === null) return hard(`a dropout runs from its word to the next section's start, and ${line.segment} is the song's last section`);
  const start = line.notes[c.firstNote]!.start;
  if (start >= line.sectionBeats - EPS) return hard(`a dropout runs from its word to the next section's start, and this word starts after its section ends (at beat ${start} of ${line.sectionBeats})`);
  // room to fade the band back in, full one engine block before the next section (dropouts.ts)
  const spanSec = line.sectionBeats * beatSec - (start * beatSec + lineTakeDelaySec(line));
  const need = DROPOUT_FADE_SEC + ENGINE_BLOCK_SEC;
  if (spanSec < need - EPS) return hard(`a dropout needs at least ${need.toFixed(3)} s from its word to the next section to bring the band back in, and this word leaves ${Math.max(0, spanSec).toFixed(3)} s`);
  if (line.nextSection.type !== 'chorus') soft(`a dropout belongs just before a chorus, and ${line.nextSection.segment} is not one`);
  // the last word before the next section: of the lines of the section on both tracks, the one whose last word stops latest
  const last = lines
    .filter((l) => l.segment === line.segment)
    .map((l) => ({ l, i: l.notes.length - 1, end: sungEnd(l, l.notes.length - 1) }))
    .reduce((m, x) => (x.end > m.end + EPS || (Math.abs(x.end - m.end) <= EPS && x.l.notes[x.i]!.start > m.l.notes[m.i]!.start) ? x : m));
  const lastWord = lineWords(last.l).at(-1)!;
  if (!(last.l === line && lastWord.firstNote === c.firstNote)) soft(`a dropout goes under the last word before the next section ("${lastWord.text}")`);
  const gap = line.sectionBeats - sungEnd(line, c.lastNote);
  if (gap < DROPOUT_GAP_BEATS - EPS) soft(`a dropout's word should end at least half a beat before ${line.nextSection.segment}, and this one ends ${Math.max(0, Number(gap.toFixed(3)))} beats before it`);
  return out;
}

/** A dropout's span (Task R4) in seconds from its section's start: from its word's sung onset (the score time plus the
 *  take's delay: lineTakeDelaySec; a rapped word's aligned start) to the next section's start. The engine adapter fades
 *  the band down over the DROPOUT_FADE_SEC before the start and back up over the DROPOUT_FADE_SEC before the end. */
export function dropoutSpanSec(c: Pick<Candidate, 'segment' | 'line' | 'rap' | 'firstNote'>, lines: readonly Line[], bpm: number): [number, number] {
  const line = lineOf(c, lines);
  const beatSec = 60 / bpm;
  return [line.notes[c.firstNote]!.start * beatSec + lineTakeDelaySec(line), line.sectionBeats * beatSec];
}

/** Where a beat repeat goes on a section's track (rap FX plan, Task R3): the line of the first word starting in the
 *  section's last half bar (BEAT_REPEAT_BEATS), from that word to the last word of that line starting in the half bar
 *  (the words its span rolls; a next line starting in the half bar too is rolled but not named); undefined when no word of the
 *  section on that track starts there. The words come from `lines` of the section on the track (`rap`). */
export function beatRepeatWords(segment: string, rap: boolean, lines: readonly Line[]): { line: number; firstNote: number; lastNote: number; word: string; lastWord: string } | undefined {
  const here = lines.filter((l) => l.segment === segment && (l.rap !== undefined) === rap);
  if (here.length === 0) return undefined;
  const sectionBeats = here[0]!.sectionBeats;
  const spanStart = sectionBeats - BEAT_REPEAT_BEATS;
  const inSpan = (x: LineNote) => x.start >= spanStart - EPS && x.start < sectionBeats - EPS;
  const at = here
    .flatMap((l) => l.notes.map((x, i) => ({ l, i, x })))
    .filter(({ x }) => inSpan(x))
    .sort((a, b) => a.x.start - b.x.start)[0];
  if (at === undefined) return undefined;
  const words = lineWords(at.l);
  const first = words.find((w) => w.firstNote === at.i);
  if (first === undefined) throw new Error(`Add vocal FX: note ${at.i} of ${segment} line ${at.l.index} starts no word`);
  // the line's words starting in the half bar (fix round 1: the moment names only those)
  const last = words.filter((w) => w.firstNote >= at.i && inSpan(at.l.notes[w.firstNote]!)).at(-1)!;
  return { line: at.l.index, firstNote: at.i, lastNote: last.lastNote, word: first.text, lastWord: last.text };
}

/** A beat repeat's span in beats from the section start (rulings round, Task R3): from the section's last half bar to
 *  the later of the section end and where the voice stops the last word of its track starting in the half bar (its
 *  padded end, Line.sungEnds), so no word comes back in after the roll; capped by the take, less the crossfade handle
 *  (a rap take's length; a sung take's section plus TAKE_TAIL_SEC). Errors name a moment off its line (lineOf). */
export function beatRepeatSpan(c: Pick<Candidate, 'segment' | 'line' | 'rap'>, lines: readonly Line[], bpm: number): [number, number] {
  const line = lineOf(c, lines);
  const beatsOf = (sec: number) => (sec * bpm) / 60;
  const spanStart = line.sectionBeats - BEAT_REPEAT_BEATS;
  const lastEnd = lines
    .filter((l) => l.segment === line.segment && sameTrack(l, line))
    .flatMap((l) => l.notes.map((x, i) => ({ start: x.start, end: sungEnd(l, i) })))
    .filter((x) => x.start >= spanStart - EPS && x.start < line.sectionBeats - EPS)
    .reduce((m, x) => Math.max(m, x.end), line.sectionBeats);
  const takeSec = line.rap !== undefined ? line.rap.takeSec : line.sectionBeats * (60 / bpm) + TAKE_TAIL_SEC;
  return [spanStart, Math.max(line.sectionBeats, Math.min(lastEnd, beatsOf(takeSec - FX_XFADE_SEC)))];
}

/** Why a beat repeat is refused, or null (rap FX plan, Task R3; Review Focus 5). Its span is the last half bar of the
 *  section (BEAT_REPEAT_BEATS), on the grid: the section must be at least that long with the replace patch's crossfade
 *  handle before it inside the take, at least one word of the section's rap must start inside it, the moment covers the
 *  words from the first one starting in it to the last one of its line starting in it (beatRepeatWords), and the
 *  section's end with its handle must lie inside the rap take (which raps on past the section end). */
function beatRepeatRefusal(c: Candidate, line: Line, lines: readonly Line[], beatSec: number): string | null {
  const spanStart = line.sectionBeats - BEAT_REPEAT_BEATS;
  if (spanStart < -EPS) return `a beat repeat fills the last half bar of its section (${BEAT_REPEAT_BEATS} beats), and this section is only ${line.sectionBeats} beats long`;
  if (spanStart * beatSec < FX_XFADE_SEC - EPS) return `a beat repeat needs ${FX_XFADE_SEC} s of the take before the section's last half bar for its crossfade, and the section is only ${line.sectionBeats} beats long`;
  const at = beatRepeatWords(line.segment, line.rap !== undefined, lines);
  if (at === undefined) return "a beat repeat needs at least one word starting in the section's last half bar, and none does";
  if (c.line !== at.line || c.firstNote !== at.firstNote || c.lastNote !== at.lastNote) return `a beat repeat covers the words from the first one starting in the section's last half bar ("${at.word}", line ${at.line + 1}) to the last one starting in it ("${at.lastWord}")`;
  const takeEnd = line.rap !== undefined ? line.rap.takeSec : line.sectionBeats * beatSec + TAKE_TAIL_SEC;
  const room = takeEnd - (line.sectionBeats * beatSec + FX_XFADE_SEC);
  if (room < -EPS) return `a beat repeat ends at the section end, and with its crossfade would run ${(-room).toFixed(3)} s past the end of the rap take (${takeEnd} s)`;
  return null;
}

/** Null when the candidate's effect fits the melody (every rule, of taste too: a run's suggestion), otherwise the first
 *  rule it fails (for the step text). Errors as melodyRules. */
export function fitsMelody(c: Candidate, lines: readonly Line[], bpm: number): string | null {
  return melodyRules(c, lines, bpm)[0]?.why ?? null;
}

/** A placed moment against the melody (owner 2026-11-29): `refusal`, the first hard rule it fails (or null), and
 *  `warnings`, the rules of taste it fails before that (the placement goes ahead with them). */
export function melodyCheck(c: Candidate, lines: readonly Line[], bpm: number): { refusal: string | null; warnings: string[] } {
  const rules = melodyRules(c, lines, bpm);
  const h = rules.find((r) => r.hard);
  return { refusal: h?.why ?? null, warnings: rules.filter((r) => !r.hard).map((r) => r.why) };
}

/** Beats a tape stop's patch runs past its word's sung end. */
const tapeStopRunOn = (bpm: number) => Math.max(TAPE_STOP_SOURCE_BEATS, (RELEASE_SEC * bpm) / 60);

/** The beats of the song a moment takes: its notes as sung (a beat repeat: its section's last half bar; a rhyme stack:
 *  plus RHYME_STACK_LATEST_SEC), plus the beat (and the onset slack) a lead-in stutter fills
 *  before its word, the SWELL_BEATS (and the onset slack: the swell ends at the onset as found) before a reverse
 *  swell's word, the half beat (at least RELEASE_SEC) a tape stop runs past its word, a hard tune's span to hardTuneEnd
 *  (through the sung extension and the release), a delay throw's echoes after its
 *  word, a syllable delay's echoes that end by the gap's end, a reverb bloom's words and its tail (to
 *  REVERB_THROW_OVERHANG_SEC past them, or the next sung note when sooner), an echo's copied words and the gap after its line, and a reverb throw's ring to the gap's end. `againstAdd`:
 *  measured against another add effect, an echo and a reverb throw take what they really sound over, under the next
 *  line too: an echo to its copy's latest end plus ECHO_TAIL_SEC (not the gap's end: the silent rest of the gap is
 *  free), a reverb throw to REVERB_THROW_OVERHANG_SEC past the gap's end (two add effects would pile up there; a
 *  replace effect under the ring does not clash). */
export function extent(c: Candidate, lines: readonly Line[], bpm: number, againstAdd = false): [number, number] {
  const line = lineOf(c, lines);
  const from = line.sectionStart + line.notes[c.firstNote]!.start;
  const to = line.sectionStart + sungEnd(line, c.lastNote);
  const beatsOf = (sec: number) => (sec * bpm) / 60;
  if (c.effect === 'stutter' || c.effect === 'pingPongStutter') return [from - STUTTER_GAP_BEATS - beatsOf(ONSET_SLACK_SEC), to];
  if (c.effect === 'reverseSwell') return [from - SWELL_BEATS - beatsOf(ONSET_SLACK_SEC), to];
  if (c.effect === 'tapeStop') return [from, to + tapeStopRunOn(bpm)];
  // the rap's effects (Task R3): a rhyme stack's later copy runs on past the word; a beat repeat is its span
  // (beatRepeatSpan: the section's last half bar, on to its last word's end)
  if (c.effect === 'rhymeStack') return [from, to + beatsOf(RHYME_STACK_LATEST_SEC)];
  // a dropout (Task R4): from its word to the next section's start
  if (c.effect === 'dropout') return [from, line.sectionStart + line.sectionBeats];
  if (c.effect === 'beatRepeat') {
    const [a, b] = beatRepeatSpan(c, lines, bpm);
    return [line.sectionStart + a, line.sectionStart + b];
  }
  if (c.effect === 'hardTune') return [from, line.sectionStart + hardTuneEnd(line, lines, bpm)];
  if (c.effect === 'delayThrow') return [from, to + DELAY_REPEATS * DELAY_BEATS];
  // its echoes end by the gap's end (syllableDelayEchoes)
  if (c.effect === 'syllableDelay') return [from, to + syllableDelayEchoes(line, lines, c) * DELAY_BEATS];
  // its words, then its tail to REVERB_THROW_OVERHANG_SEC past their sung end, or to the next sung note when sooner
  if (c.effect === 'reverbBloom') return [from, Math.min(to + beatsOf(REVERB_THROW_OVERHANG_SEC), line.sectionStart + gapEnd(line, lines, c.lastNote))];
  const gap = line.sectionStart + gapEnd(line, lines, c.lastNote);
  if (c.effect === 'echo') {
    const words = lineWords(line);
    const ring = line.sectionStart + echoEnd(line, words, echoBound(c), bpm) + beatsOf(ECHO_TAIL_SEC);
    return [line.sectionStart + line.notes[echoFirstNote(c, words)]!.start, againstAdd ? ring : gap];
  }
  if (c.effect === 'reverbThrow') return [from, gap + (againstAdd ? beatsOf(REVERB_THROW_OVERHANG_SEC) : 0)];
  return [from, to];
}

/** Every moment of `effect` on section `segment` (its rap lines when `rap`, else its sung lines) whose words
 *  (momentWords: the line for a line effect, the word, an echo's copied words, a syllable delay's last word, a reverb
 *  bloom's run of whole words, a beat repeat's words starting in its half bar) are `words`, in song order (line, then note): a word sung twice gives two. Each carries
 *  `reason`. */
export function momentsOnWords(segment: string, rap: boolean, effect: VocalFxEffect, words: string, lines: readonly Line[], reason: string): Candidate[] {
  const shapes: Candidate[] = [];
  for (const line of lines.filter((l) => l.segment === segment && (l.rap !== undefined) === rap)) {
    const ws = lineWords(line);
    const base = { segment: line.segment, line: line.index, effect, reason, source: 'melody' as const, strength: 0, ...(rap ? { rap: true as const } : {}) };
    if (LINE_EFFECTS.includes(effect)) shapes.push({ ...base, firstNote: 0, lastNote: line.notes.length - 1 });
    else if (effect === 'syllableDelay') shapes.push({ ...base, firstNote: line.notes.length - 1, lastNote: line.notes.length - 1 });
    else if (effect === 'reverbBloom') {
      for (let i = 0; i < ws.length; i++) for (let j = i; j < ws.length; j++) shapes.push({ ...base, firstNote: ws[i]!.firstNote, lastNote: ws[j]!.lastNote });
    } else if (effect === 'echo') {
      const last = ws.at(-1)!;
      for (let k = 1; k <= Math.min(MAX_ECHO_WORDS, ws.length); k++) shapes.push({ ...base, firstNote: last.firstNote, lastNote: last.lastNote, echoWords: k });
    } else if (effect === 'beatRepeat') {
      // a run of whole words (beatRepeatRefusal: those starting in the half bar)
      for (let i = 0; i < ws.length; i++) for (let j = i; j < ws.length; j++) shapes.push({ ...base, firstNote: ws[i]!.firstNote, lastNote: ws[j]!.lastNote });
    } else for (const w of ws) shapes.push({ ...base, firstNote: w.firstNote, lastNote: w.lastNote });
  }
  return shapes.filter((c) => momentWords(c, lines) === words);
}

/** A vocal-fx artifact of the song as the moment it was made on (FixedMoment): the line of its section whose words
 *  (as the list shows them: the line, the word, an echo's copied words) are its words, the nearest by time when
 *  several are (a repeated line), measured where its patch starts (take seconds from the section start, less the
 *  take's delay, plus the onset lead the service starts a span by): at its word, a
 *  beat before a lead-in stutter's word, SWELL_BEATS before a reverse swell's, in the gap after an echo's line. Errors
 *  name an artifact whose words no line of its section has. */
export function fixedMoment(
  fx: { readonly id: string; readonly segment: string; readonly rap: boolean; readonly effect: VocalFxEffect; readonly words: string; readonly startSec: number },
  lines: readonly Line[],
  bpm: number,
): FixedMoment {
  const matching = momentsOnWords(fx.segment, fx.rap, fx.effect, fx.words, lines, 'kept');
  if (matching.length === 0) {
    throw new Error(
      fx.rap
        ? `Add vocal FX: the ${fx.effect} on "${fx.words}" in ${fx.segment} (${fx.id}) matches no rap line of the section (its rap take's words are not lined up): reject it, or make the rap again`
        : `Add vocal FX: the ${fx.effect} on "${fx.words}" in ${fx.segment} (${fx.id}) matches no sung line of the section any more (the words were changed since): reject it, or sing the section again`,
    );
  }
  // fx.startSec is take time (the score plus the take's delay: none on a rap take) and starts ONSET_LEAD_SEC before the
  // onset found: back to score time at the onset, in beats from the section start
  // (a dropout's startSec is its word's sung onset: no onset lead)
  const at = ((fx.startSec - (fx.rap ? 0 : TAKE_DELAY_MS / 1000) + (fx.effect === 'dropout' ? 0 : ONSET_LEAD_SEC)) * bpm) / 60;
  const anchor = (c: Candidate) => {
    const line = lineOf(c, lines);
    const start = line.notes[c.firstNote]!.start;
    if (c.effect === 'echo') return sungEnd(line, line.notes.length - 1);
    if (c.effect === 'stutter' || c.effect === 'pingPongStutter') return start - STUTTER_GAP_BEATS;
    if (c.effect === 'reverseSwell') return start - SWELL_BEATS;
    // on the grid: its section's last half bar
    if (c.effect === 'beatRepeat') return line.sectionBeats - BEAT_REPEAT_BEATS;
    return start;
  };
  const best = matching.reduce((a, b) => (Math.abs(anchor(b) - at) < Math.abs(anchor(a) - at) ? b : a));
  return { ...best, id: fx.id };
}

/** The first of `others` that `c` overlaps in song time (extent; across section boundaries), or undefined. Two replace
 *  effects of one section must also keep MIN_REPLACE_GAP_SEC apart (they split the same take). A rap effect and a lead
 *  effect do not clash where their overlap ends by the lead effect's section start (a lead-in into its section). The rule every new
 *  moment meets: one the rules choose, one a person places, a copy into another section. */
export function clashWith<T extends Candidate>(c: Candidate, others: readonly T[], lines: readonly Line[], bpm: number): T | undefined {
  const beatSec = 60 / bpm;
  return others.find((k) => {
    // a dropout is on the band, not the voice: it is in the way of another dropout only
    if ((VOCAL_FX_MODE[c.effect] === 'band') !== (VOCAL_FX_MODE[k.effect] === 'band')) return false;
    const [a0, a1] = extent(c, lines, bpm, VOCAL_FX_MODE[k.effect] === 'add');
    const [b0, b1] = extent(k, lines, bpm, VOCAL_FX_MODE[c.effect] === 'add');
    const gapBeats = Math.max(b0 - a1, a0 - b1);
    // two replace effects split one take only on one track of one section
    if (k.segment === c.segment && (k.rap === true) === (c.rap === true) && VOCAL_FX_MODE[c.effect] === 'replace' && VOCAL_FX_MODE[k.effect] === 'replace') return gapBeats * beatSec < MIN_REPLACE_GAP_SEC - EPS;
    if (gapBeats >= -EPS) return false;
    // a rap effect and a lead effect (rulings round, Task R3) may overlap where the lead effect's overlapping part lies
    // before its own section's start: a lead-in into the next section (a reverse swell, a lead-in or ping-pong
    // stutter) over the end of a rap section
    if ((k.rap === true) !== (c.rap === true)) {
      const lead = c.rap === true ? k : c;
      if (Math.min(a1, b1) <= lineOf(lead, lines).sectionStart + EPS) return false;
    }
    return true;
  });
}

/** The other sections of the song of the same section type as `segment` (sectionTypeOfSegment: "chorus2" and a "Hook"
 *  stored as a chorus), in song order, each once; undefined when the type of `segment` cannot be told. */
export function sameTypeSections(song: Pick<Song, 'songStructure'>, segment: string): string[] | undefined {
  const type = sectionTypeOfSegment(song, segment);
  if (type === undefined) return undefined;
  const out: string[] = [];
  for (const s of song.songStructure) {
    if (s.name !== segment && !out.includes(s.name) && sectionTypeOfSegment(song, s.name) === type) out.push(s.name);
  }
  return out;
}

/** An effect that is already on some words of a section (an artifact of the song, any state). */
export type EffectOnWords = { readonly segment: string; readonly rap: boolean; readonly effect: VocalFxEffect; readonly words: string };

/** The same moment as `origin` in another section of its type: `candidate` there, or `why` none is. */
export type SameTypeMatch = { readonly segment: string; readonly candidate: Candidate } | { readonly segment: string; readonly why: string };

/**
 * `origin`'s effect on the same words (momentWords, exactly) in every other section of its section type
 * (sameTypeSections): "Approve in every Chorus", "…and in every Chorus" in the piano roll's menu, and the copies a
 * suggestion run makes, all through this one rule. Where the words are sung more than once in a section, the copy goes
 * on the same occurrence as the origin's in its own section (the first "Notice" of chorus 1 → the first of chorus 2).
 * A section is skipped, with why, where the words are not sung (or not that many times), and where `existing` already
 * has the effect on those words there. Not checked here: fitsMelody and the overlap rules (the caller checks those
 * against everything it has). Errors name a section type that cannot be told, and an origin that is not a moment on
 * its words.
 */
export function sameTypeMatches(song: Pick<Song, 'songStructure'>, lines: readonly Line[], origin: Candidate, existing: readonly EffectOnWords[]): SameTypeMatch[] {
  const others = sameTypeSections(song, origin.segment);
  if (others === undefined) throw new Error(`sameTypeMatches: the type of the section "${origin.segment}" cannot be told`);
  const words = momentWords(origin, lines);
  const rap = origin.rap === true;
  const own = momentsOnWords(origin.segment, rap, origin.effect, words, lines, origin.reason);
  // an echo of more words than its line has copies the whole line: the same moment as one of exactly that many
  const echoCount = (c: Candidate) => (c.echoWords === undefined ? undefined : Math.min(c.echoWords, lineWords(lineOf(c, lines)).length));
  const k = own.findIndex((c) => c.line === origin.line && c.firstNote === origin.firstNote && c.lastNote === origin.lastNote && echoCount(c) === echoCount(origin));
  if (k < 0) throw new Error(`sameTypeMatches: the ${origin.effect} on ${origin.segment} line ${origin.line} is not a moment on its own words "${words}"`);
  return others.map((segment): SameTypeMatch => {
    if (existing.some((e) => e.segment === segment && e.rap === rap && e.effect === origin.effect && e.words === words)) return { segment, why: `it already has this effect on “${words}”` };
    const there = momentsOnWords(segment, rap, origin.effect, words, lines, origin.reason);
    if (there.length === 0) return { segment, why: rap ? `it has no rap on “${words}”` : `“${words}” is not sung there` };
    if (there.length <= k) return { segment, why: `“${words}” is ${rap ? 'rapped' : 'sung'} there only ${there.length === 1 ? 'once' : `${there.length} times`}` };
    return { segment, candidate: there[k]! };
  });
}

/** An effect made by an older version of Add vocal FX, whose previews are incomplete: an add effect without
 *  previewEndSec (its previews stopped before the word's end: OLD_VOCAL_FX_PREVIEW), or one whose patch starts before
 *  its section but whose preview was cut at the section start (previewStartSec 0 or absent). Approving one renders it
 *  again (owner 2026-11-29). */
export function isOlderVersionFx(v: { readonly mode: VocalFxMode; readonly startSec: number; readonly previewEndSec?: number | undefined; readonly previewStartSec?: number | undefined }): boolean {
  if (v.mode !== 'add') return false;
  if (v.previewEndSec === undefined) return true;
  return v.startSec < 0 && (v.previewStartSec === undefined || v.previewStartSec >= 0);
}

/** The song's vocal-fx artifacts as effects on words (EffectOnWords), any state. */
export function effectsOnWords(song: Song): EffectOnWords[] {
  return vocalFxOf(song).map((a) => {
    if (a.attachedTo.scope !== 'segment') throw new Error(`effectsOnWords: the vocal-fx artifact "${a.id}" is not attached to a section`);
    if (a.vocalFx === undefined) throw new Error(`effectsOnWords: the vocal-fx artifact "${a.id}" has no vocalFx`);
    return { segment: a.attachedTo.segment, rap: isRapFx(a), effect: a.vocalFx.effect, words: a.vocalFx.words };
  });
}

export { sectionTypeOfSegment };

/** A moment a person places (owner 2026-11-29; the brain's vocalFx task option `place`): an effect on a sung line's
 *  notes (as a Candidate: `line` is the line's index in its section, firstNote..lastNote the word's notes, or the whole
 *  line for a line effect), with the reason its row shows. An echo copies exactly its `echoWords` last words of the
 *  line. `replaces`: an effect made by an older version that this one renders again (the result removes it). Only the
 *  effects runs suggest (SUGGESTED_EFFECTS). */
export const VocalFxPlaceSchema = z
  .object({
    segment: z.string().min(1),
    line: z.number().int().nonnegative(),
    firstNote: z.number().int().nonnegative(),
    lastNote: z.number().int().nonnegative(),
    effect: z.enum(VOCAL_FX_EFFECTS).refine((e) => SUGGESTED_EFFECTS.includes(e), (e) => ({ message: `"${e}" is no longer added (it is not one of ${SUGGESTED_EFFECTS.join(', ')})` })),
    echoWords: z.number().int().min(1).max(MAX_ECHO_WORDS).optional(),
    reason: z.string().trim().min(1).max(300),
    replaces: z.string().min(1).optional(),
    /** On the section's rap line `line` (rap FX plan, Task R2), not its sung one. */
    rap: z.literal(true).optional(),
  })
  .strict()
  .refine((p) => (p.effect === 'echo') === (p.echoWords !== undefined), 'an echo needs echoWords, and only an echo has them');
export type PlaceMoment = z.infer<typeof VocalFxPlaceSchema>;

/** A candidate as a placed moment, with its reason (and the older effect it renders again). */
export function placeOf(c: Candidate, reason: string, replaces?: string): PlaceMoment {
  return {
    segment: c.segment,
    line: c.line,
    firstNote: c.firstNote,
    lastNote: c.lastNote,
    effect: c.effect,
    ...(c.echoWords !== undefined ? { echoWords: c.echoWords } : {}),
    reason,
    ...(replaces !== undefined ? { replaces } : {}),
    ...(c.rap === true ? { rap: true as const } : {}),
  };
}

/** Why an echo of exactly its `echoWords` words does not fit the gap after its line, or null (a copy or a placed echo
 *  keeps the words it was asked for: fewer would be other words; fx.py refuses a copy past the gap's end). */
export function exactEchoRefusal(c: Candidate, lines: readonly Line[], bpm: number): string | null {
  if (c.effect !== 'echo') return null;
  const want = c.echoWords!;
  const fit = echoWordsThatFit(c, lines, bpm);
  return fit >= Math.min(want, lineWords(lineOf(c, lines)).length) ? null : `only ${fit} of the echo's ${want} words fit the gap after the line`;
}

/** Why a moment is refused by the overlap and spacing rules against `others`, or null; `inSong`: the ones already in
 *  the song (named so). */
export function clashRefusal(c: Candidate, others: readonly Candidate[], lines: readonly Line[], bpm: number, inSong: ReadonlySet<Candidate>): string | null {
  const clash = clashWith(c, others, lines, bpm);
  if (clash === undefined) return null;
  return `too close to the ${clash.effect} on "${momentWords(clash, lines)}"${inSong.has(clash) ? ', which is already in the song' : ''}`;
}

/** A vocal-fx artifact of the song as the moment it was made on (fixedMoment), with what a placement may do to it:
 *  `displaceable` when it is a pending suggestion that is off (unticked, not approved): a placed moment it overlaps
 *  removes it (owner 2026-11-29); a ticked or approved one stands in the way. */
export type ExistingMoment = FixedMoment & { readonly displaceable: boolean };

/** The takes that play, each with its artifact id: the lead's by its section, the rap's by playingKey(section, true).
 *  What the brain's playingLeadTakes and playingRapTakes and the web (from its stale takes) all tell. */
export type PlayingTakes = ReadonlyMap<string, string>;

/** The key of a section's playing take in PlayingTakes: the section for the lead, "rap" and the section for the rap. */
export const playingKey = (segment: string, rap: boolean): string => (rap ? `rap\u0000${segment}` : segment);

/** Whether the take of a line (its section, on its track) plays. */
export const linePlays = (playing: PlayingTakes, line: Pick<Line, 'segment' | 'rap'>): boolean => playing.has(playingKey(line.segment, line.rap !== undefined));

/** Every vocal-fx artifact of the song whose take is its section's playing lead take (`playing`), in any state, as the
 *  moment it was made on: what a placed moment may not overlap (or displaces, ExistingMoment). An effect whose take
 *  does not play (re-sung, stale, muted) is silent, and an old stutter never plays: neither is in the way. `exclude`:
 *  ids left out (the older effects being rendered again). `lines`: the lines of the playing sections. */
export function existingMoments(song: Song, lines: readonly Line[], playing: PlayingTakes, exclude: ReadonlySet<string>): ExistingMoment[] {
  const out: ExistingMoment[] = [];
  for (const a of vocalFxOf(song)) {
    if (exclude.has(a.id) || a.vocalFx === undefined || isOldStutter(a.vocalFx)) continue;
    if (a.attachedTo.scope !== 'segment') throw new Error(`Add vocal FX: the vocal-fx artifact "${a.id}" is not attached to a section`);
    const take = vocalFxTakeOf(song, a);
    const rap = isRapFx(a);
    if (take === undefined || playing.get(playingKey(a.attachedTo.segment, rap)) !== take.id) continue;
    const m = fixedMoment({ id: a.id, segment: a.attachedTo.segment, rap, ...a.vocalFx }, lines, song.bpm);
    out.push({ ...m, displaceable: a.vocalFx.approved !== true && a.muted === true });
  }
  return out;
}

/** A placed moment the rules let in: its warnings (rules of taste it breaks: melodyCheck) and the ids of the pending,
 *  unticked effects it displaces. */
export type AcceptedPlace<T> = { readonly c: T; readonly warnings: string[]; readonly displaces: string[] };

/**
 * The moments a person placed (the piano roll's Add vocal effect, Approve in every Chorus, Re-render): no caps apply
 * (the person chose them), and of the melody's rules only the hard ones refuse (melodyCheck; an echo keeps exactly its
 * words); the rules of taste come back as warnings. A placed moment overlapping an effect of the song (`existing`) that
 * is pending and off displaces it; one overlapping a ticked or approved effect, or a placed one accepted before it, is
 * refused (clashWith). `lines` are the lines of the sections whose lead take plays: a moment elsewhere is refused. The
 * brain's place run and the web's pre-checks both run this, so they agree.
 */
export function checkPlaced<T extends Candidate>(
  placed: readonly T[],
  lines: readonly Line[],
  bpm: number,
  existing: readonly ExistingMoment[],
): { accepted: AcceptedPlace<T>[]; refused: { c: T; why: string }[] } {
  if (!(bpm > 0)) throw new Error(`checkPlaced: the tempo must be positive, got ${bpm}`);
  const accepted: AcceptedPlace<T>[] = [];
  const refused: { c: T; why: string }[] = [];
  let standing: ExistingMoment[] = [...existing];
  const inSong = new Set<Candidate>(existing);
  for (const c of placed) {
    if (!lines.some((l) => l.segment === c.segment && onTrackOf(l, c))) {
      refused.push({ c, why: c.rap ? 'its rap take does not play, or its words are not lined up (make the rap, or unmute it, and run Add vocal FX)' : 'its lead take does not play (sing the section, or unmute its take)' });
      continue;
    }
    const { refusal, warnings } = melodyCheck(c, lines, bpm);
    const why = refusal ?? exactEchoRefusal(c, lines, bpm);
    if (why !== null) {
      refused.push({ c, why });
      continue;
    }
    // the pending, unticked effects it overlaps make way; anything else in the way refuses it
    const displaced = standing.filter((e) => e.displaceable && clashWith(c, [e], lines, bpm) !== undefined);
    const rest = standing.filter((e) => !displaced.includes(e));
    const clash = clashRefusal(c, [...rest, ...accepted.map((a) => a.c)], lines, bpm, inSong);
    if (clash !== null) {
      refused.push({ c, why: clash });
      continue;
    }
    standing = rest;
    accepted.push({ c, warnings, displaces: displaced.map((e) => e.id) });
  }
  return { accepted, refused };
}
