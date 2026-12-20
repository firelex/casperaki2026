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

import { sectionTypeOfSegment } from './section-types.js';
import { sungEnds } from './sung-ends.js';
import { sungLines } from './sung-lines.js';
import { sungNotesOfSong, type SungNote } from './sung-melody.js';
import type { Song } from './schemas/song.js';
import { beatsPerBar, timeSignatureOf, type TimeSignature } from './time-signature.js';
import { z } from 'zod';

import { FX_XFADE_SEC, isOldStutter, VOCAL_FX_EFFECTS, VOCAL_FX_MODE, vocalFxOf, vocalFxTakeOf, type VocalFxEffect } from './vocal-fx.js';

/** The delay Sing gives every take (ms): a take's audio starts this long after its section (the brain's singTask.ts
 *  re-exports it). A vocal-fx patch's seconds are take seconds: the score's plus this. */
export const TAKE_DELAY_MS = 6;

/** A sung line: a run of notes of one section, split where the gap after a note is at least 1 beat (the rule of
 *  `endOfPhrase` in sung-melody.ts). `index` counts the section's lines from 0; `sectionBeats` is the section's length, `sectionStart` the beats of the
 *  song before it (beats are quarter notes; a bar is beatsPerBar(timeSignature) of them). `sungEnds[i]` is the beat where the voice stops singing `notes[i]` (sung.ts:
 *  at or after its written end). */
export type Line = { segment: string; index: number; notes: SungNote[]; sungEnds: number[]; text: string; sectionBeats: number; sectionStart: number; timeSignature: TimeSignature };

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
};

/** A moment already in the song that a new run keeps (approved and playing: owner 2026-11-29), as a candidate on its
 *  line (fixedMoment), with its artifact's id. chooseMoments counts it as chosen. */
export type FixedMoment = Candidate & { id: string };

/** A word of a line: its text (syllables joined) and its notes. */
export type Word = { text: string; firstNote: number; lastNote: number };

const EPS = 1e-6;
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
export const STUTTER_GAP_BEATS = 1;
/** tapeStop: the least length of the word (the service slows its last half beat, which then lasts a whole beat: half
 *  a beat past the word's end). */
export const TAPE_STOP_SOURCE_BEATS = 0.5;
/** reverseSwell: the swell rises over this many beats (half a bar) before the word, which starts within a bar's first
 *  beat (fx.py SWELL_BEATS, owner 2026-11-29; a pickup half a beat in too, owner 2026-12-06). */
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

const end = (n: SungNote) => n.start + n.duration;
/** The pitch changes of notes first..last of a line: each note on another pitch than the one before it. */
export const pitchChanges = (line: Pick<Line, 'notes'>, first: number, last: number): number =>
  line.notes.slice(first + 1, last + 1).filter((n, i) => n.midi !== line.notes[first + i]!.midi).length;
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
  const nextNote = songNotes(lines).filter((x) => x.start > lastStart + EPS).reduce<number | undefined>((m, x) => (m === undefined || x.start < m ? x.start : m), undefined);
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

/** The sung lines of the song, in song order (sections without a sung melody have none): the lines the takes are
 *  sung and re-sung by (sungLines: 4-bar blocks, split again at a rest of a beat or more), so an effect never spans
 *  two of them and moving notes cannot split its line from under it (owner 2026-12-12; before, a line was any run of
 *  notes between rests of a beat, which made a breathless verse one line). Effects that ring into the silence after
 *  their word measure it to the next sung note, so a line running straight into the next leaves them no room. Errors
 *  name a note without a word: effects are chosen on sung words. */
export function linesOf(song: Song): Line[] {
  const melody = sungNotesOfSong(song);
  const structure = song.songStructure;
  const ts = timeSignatureOf(song);
  const barBeats = beatsPerBar(ts);
  const sortedOf = (name: string) => [...(melody[name] ?? [])].sort((a, b) => a.start - b.start);
  // Beats from a section's end to the next sung note of the song, null when none follows: what Sing sends the singer
  // (plan.ts restAfterOf). A section Sing sang once for several places takes the least rest over them; this one may
  // be longer, which only places the sung end later (never inside the voice).
  const restAfterOf = (i: number): number | null => {
    let beats = 0;
    for (const next of structure.slice(i + 1)) {
      const first = sortedOf(next.name)[0];
      if (first) return beats + first.start;
      beats += next.bars.length * barBeats;
    }
    return null;
  };
  const out: Line[] = [];
  let sectionStart = 0;
  structure.forEach((section, si) => {
    const start = sectionStart;
    const sectionBeats = section.bars.length * barBeats;
    sectionStart += sectionBeats;
    if (!melody[section.name]) return;
    const sorted = sortedOf(section.name);
    for (const n of sorted) {
      if (n.word === undefined) throw new Error(`Add vocal FX: ${section.name}: the sung note at beat ${n.start} has no word (write the lyrics and sing the section first)`);
    }
    const sung = sungEnds(sorted, sectionBeats, restAfterOf(si), ts);
    sungLines(sorted.map((n) => ({ ...n, word: n.word! })), ts).forEach((group, index) => {
      const notes = group.map((i) => sorted[i]!);
      out.push({ segment: section.name, index, notes, sungEnds: group.map((i) => sung[i]!), text: lineWords({ notes }).map((w) => w.text).join(' '), sectionBeats, sectionStart: start, timeSignature: ts });
    });
  });
  return out;
}

function lineOf(c: Pick<Candidate, 'segment' | 'line'>, lines: readonly Line[]): Line {
  const line = lines.find((l) => l.segment === c.segment && l.index === c.line);
  if (!line) throw new Error(`Add vocal FX: a moment names ${c.segment} line ${c.line}, which is not a sung line of the song`);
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

/** The notes of a section over all its lines: start and sung end. */
const sectionNotes = (segment: string, lines: readonly Line[]) =>
  lines.filter((l) => l.segment === segment).flatMap((l) => l.notes.map((n, i) => ({ start: n.start, sungEnd: sungEnd(l, i) })));

/** Where the silence after the line's note i ends: the next note of the section, or the section end (an effect in
 *  the gap never runs into the next section). */
function gapEnd(line: Line, lines: readonly Line[], i: number): number {
  const notes = sectionNotes(line.segment, lines);
  const next = notes.find((n) => n.start > line.notes[i]!.start + EPS);
  if (next) return next.start;
  // the section's last phrase may be sung on past the section end (sung.ts sungUntil: up to CODA_BEATS): its gap
  // never ends before the voice stops (fx.py reverb_throw refuses a gap ending before its word)
  return Math.max(line.sectionBeats, ...notes.map((n) => n.sungEnd));
}

/** Beats of silence after the voice stops singing the line's note i, to the next note of the section or to the section
 *  end. */
export const gapAfter = (line: Line, lines: readonly Line[], i: number): number => gapEnd(line, lines, i) - sungEnd(line, i);

/** The notes of every line in song time (beats from the song start): start and sung end. */
const songNotes = (lines: readonly Line[]) => lines.flatMap((l) => l.notes.map((n, i) => ({ segment: l.segment, start: l.sectionStart + n.start, sungEnd: l.sectionStart + sungEnd(l, i) })));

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
  const first = line.notes[c.firstNote]!;
  const beatSec = 60 / bpm;
  // the service may start a replace span ONSET_SLACK_SEC early, and its crossfade handle before that must lie in the take
  if (VOCAL_FX_MODE[c.effect] === 'replace' && first.start * beatSec < ONSET_SLACK_SEC + FX_XFADE_SEC - EPS) {
    return hard(`a ${c.effect} needs ${(ONSET_SLACK_SEC + FX_XFADE_SEC).toFixed(2)} s before its first word inside the section, and the word at beat ${first.start} has ${(first.start * beatSec).toFixed(3)} s`);
  }
  // ...and its end (a tape stop's run-on, a hard tune's span to hardTuneEnd included) with the handle after it too (a
  // section's last word, at a slow tempo)
  if (VOCAL_FX_MODE[c.effect] === 'replace') {
    const spanEnd = c.effect === 'hardTune' ? hardTuneEnd(line, lines, bpm) : sungEnd(line, c.lastNote) + (c.effect === 'tapeStop' ? tapeStopRunOn(bpm) : 0);
    const room = line.sectionBeats * beatSec + TAKE_TAIL_SEC - (spanEnd * beatSec + FX_XFADE_SEC);
    if (room < -EPS) return hard(`a ${c.effect} would run ${(-room).toFixed(3)} s past the end of the sung take (its section plus ${TAKE_TAIL_SEC} s)`);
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
    return after >= THROW_GAP_BEATS - EPS ? null : `needs a gap of at least 1 beat after the word, and this one has ${after} beats after the voice stops`;
  };
  switch (c.effect) {
    case 'stutter': {
      const syllables = c.lastNote - c.firstNote + 1;
      if (bpm > STUTTER_MAX_BPM + EPS) return hard(`a lead-in stutter needs a 1/16 note at least as long as its ${STUTTER_SLICE_SEC} s slice: at most ${STUTTER_MAX_BPM} bpm, and the song is at ${bpm}`);
      if (syllables > 2) soft(`a lead-in stutter needs a word of 1 or 2 syllables, and this one has ${syllables}`);
      if (Math.abs(first.start * 2 - Math.round(first.start * 2)) > EPS) soft(`a lead-in stutter needs a word starting on a beat or half beat, and this one starts at beat ${first.start}`);
      // its slices are cut from the word's start, which may be found ONSET_LATE_SEC late
      if (sungLength(line, c) * beatSec < STUTTER_SLICE_SEC + ONSET_LATE_SEC - EPS) soft(`a lead-in stutter needs a word sung for at least ${(STUTTER_SLICE_SEC + ONSET_LATE_SEC).toFixed(2)} s, its slice`);
      // an add patch over the beat before the word, which may lie in the previous section (song time): that beat must
      // be silent in the takes, the sung extension included, even when the service starts it ONSET_SLACK_SEC early
      const word = line.sectionStart + first.start;
      const need = STUTTER_GAP_BEATS + (ONSET_SLACK_SEC * bpm) / 60;
      const prev = songNotes(lines)
        .filter((x) => x.start < word - EPS)
        .reduce<{ segment: string; sungEnd: number } | undefined>((m, x) => (m === undefined || x.sungEnd > m.sungEnd ? x : m), undefined);
      if (prev !== undefined && word - prev.sungEnd < need - EPS) {
        soft(`a lead-in stutter needs a beat plus ${ONSET_SLACK_SEC.toFixed(2)} s without singing before the word, and this one has ${word - prev.sungEnd} beats after the voice stops${prev.segment !== line.segment ? ' (in the section before)' : ''}`);
      }
      if (word - need < -EPS) return hard(`a lead-in stutter fills the beat before the word, and the word at beat ${first.start} of the song's first section leaves no beat before the song starts`);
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
    case 'reverseSwell':
      if (wi !== 0) return hard('a reverse swell rises into the first word of a line');
      // owner 2026-12-06: a pickup sung within the bar's first beat ("So" half a beat in) is fine too
      if (first.start - Math.floor(first.start / beatsPerBar(line.timeSignature) + EPS) * beatsPerBar(line.timeSignature) >= 1 - EPS) return hard(`a reverse swell rises into a word sung within a bar's first beat, and this one starts at beat ${first.start}`);
      // it ends at the word's onset as found, which may be ONSET_SLACK_SEC early (extent)
      if (line.sectionStart + first.start - SWELL_BEATS - (ONSET_SLACK_SEC * bpm) / 60 < -EPS) return hard(`a reverse swell rises through the ${SWELL_BEATS} beats before the word, and the word at beat ${first.start} of the song's first section leaves no room before the song starts`);
      return out;
    default:
      throw new Error(`fitsMelody: no rule for the effect "${c.effect}"`);
  }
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

/** The beats of the song a moment takes: its notes as sung, plus the beat (and the onset slack) a lead-in stutter fills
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
  if (c.effect === 'stutter') return [from - STUTTER_GAP_BEATS - beatsOf(ONSET_SLACK_SEC), to];
  if (c.effect === 'reverseSwell') return [from - SWELL_BEATS - beatsOf(ONSET_SLACK_SEC), to];
  if (c.effect === 'tapeStop') return [from, to + tapeStopRunOn(bpm)];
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

/** Every moment of `effect` on section `segment` whose words (momentWords: the line for a line effect, the word, an
 *  echo's copied words, a syllable delay's last word, a reverb bloom's run of whole words) are `words`, in song order
 *  (line, then note): a word sung twice gives two. Each carries `reason`. */
export function momentsOnWords(segment: string, effect: VocalFxEffect, words: string, lines: readonly Line[], reason: string): Candidate[] {
  const shapes: Candidate[] = [];
  for (const line of lines.filter((l) => l.segment === segment)) {
    const ws = lineWords(line);
    const base = { segment: line.segment, line: line.index, effect, reason, source: 'melody' as const, strength: 0 };
    if (LINE_EFFECTS.includes(effect)) shapes.push({ ...base, firstNote: 0, lastNote: line.notes.length - 1 });
    else if (effect === 'syllableDelay') shapes.push({ ...base, firstNote: line.notes.length - 1, lastNote: line.notes.length - 1 });
    else if (effect === 'reverbBloom') {
      for (let i = 0; i < ws.length; i++) for (let j = i; j < ws.length; j++) shapes.push({ ...base, firstNote: ws[i]!.firstNote, lastNote: ws[j]!.lastNote });
    } else if (effect === 'echo') {
      const last = ws.at(-1)!;
      for (let k = 1; k <= Math.min(MAX_ECHO_WORDS, ws.length); k++) shapes.push({ ...base, firstNote: last.firstNote, lastNote: last.lastNote, echoWords: k });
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
  fx: { readonly id: string; readonly segment: string; readonly effect: VocalFxEffect; readonly words: string; readonly startSec: number },
  lines: readonly Line[],
  bpm: number,
): FixedMoment {
  const matching = momentsOnWords(fx.segment, fx.effect, fx.words, lines, 'kept');
  if (matching.length === 0) {
    throw new Error(`Add vocal FX: the ${fx.effect} on "${fx.words}" in ${fx.segment} (${fx.id}) matches no sung line of the section any more (the words were changed since): reject it, or sing the section again`);
  }
  // fx.startSec is take time (the score plus the take's delay) and starts ONSET_LEAD_SEC before the onset found: back
  // to score time at the onset, in beats from the section start
  const at = ((fx.startSec - TAKE_DELAY_MS / 1000 + ONSET_LEAD_SEC) * bpm) / 60;
  const anchor = (c: Candidate) => {
    const line = lineOf(c, lines);
    const start = line.notes[c.firstNote]!.start;
    if (c.effect === 'echo') return sungEnd(line, line.notes.length - 1);
    if (c.effect === 'stutter') return start - STUTTER_GAP_BEATS;
    if (c.effect === 'reverseSwell') return start - SWELL_BEATS;
    return start;
  };
  const best = matching.reduce((a, b) => (Math.abs(anchor(b) - at) < Math.abs(anchor(a) - at) ? b : a));
  return { ...best, id: fx.id };
}

/** The first of `others` that `c` overlaps in song time (extent; across section boundaries), or undefined. Two replace
 *  effects of one section must also keep MIN_REPLACE_GAP_SEC apart (they split the same take). The rule every new
 *  moment meets: one the rules choose, one a person places, a copy into another section. */
export function clashWith<T extends Candidate>(c: Candidate, others: readonly T[], lines: readonly Line[], bpm: number): T | undefined {
  const beatSec = 60 / bpm;
  return others.find((k) => {
    const [a0, a1] = extent(c, lines, bpm, VOCAL_FX_MODE[k.effect] === 'add');
    const [b0, b1] = extent(k, lines, bpm, VOCAL_FX_MODE[c.effect] === 'add');
    const gapBeats = Math.max(b0 - a1, a0 - b1);
    if (k.segment === c.segment && VOCAL_FX_MODE[c.effect] === 'replace' && VOCAL_FX_MODE[k.effect] === 'replace') return gapBeats * beatSec < MIN_REPLACE_GAP_SEC - EPS;
    return gapBeats < -EPS;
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
export type EffectOnWords = { readonly segment: string; readonly effect: VocalFxEffect; readonly words: string };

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
  const own = momentsOnWords(origin.segment, origin.effect, words, lines, origin.reason);
  // an echo of more words than its line has copies the whole line: the same moment as one of exactly that many
  const echoCount = (c: Candidate) => (c.echoWords === undefined ? undefined : Math.min(c.echoWords, lineWords(lineOf(c, lines)).length));
  const k = own.findIndex((c) => c.line === origin.line && c.firstNote === origin.firstNote && c.lastNote === origin.lastNote && echoCount(c) === echoCount(origin));
  if (k < 0) throw new Error(`sameTypeMatches: the ${origin.effect} on ${origin.segment} line ${origin.line} is not a moment on its own words "${words}"`);
  return others.map((segment): SameTypeMatch => {
    if (existing.some((e) => e.segment === segment && e.effect === origin.effect && e.words === words)) return { segment, why: `it already has this effect on “${words}”` };
    const there = momentsOnWords(segment, origin.effect, words, lines, origin.reason);
    if (there.length === 0) return { segment, why: `“${words}” is not sung there` };
    if (there.length <= k) return { segment, why: `“${words}” is sung there only ${there.length === 1 ? 'once' : `${there.length} times`}` };
    return { segment, candidate: there[k]! };
  });
}

/** An effect made by an older version of Add vocal FX, whose previews are incomplete: an add effect without
 *  previewEndSec (its previews stopped before the word's end: OLD_VOCAL_FX_PREVIEW), or one whose patch starts before
 *  its section but whose preview was cut at the section start (previewStartSec 0 or absent). Approving one renders it
 *  again (owner 2026-11-29). */
export function isOlderVersionFx(v: { readonly mode: 'replace' | 'add'; readonly startSec: number; readonly previewEndSec?: number | undefined; readonly previewStartSec?: number | undefined }): boolean {
  if (v.mode !== 'add') return false;
  if (v.previewEndSec === undefined) return true;
  return v.startSec < 0 && (v.previewStartSec === undefined || v.previewStartSec >= 0);
}

/** The song's vocal-fx artifacts as effects on words (EffectOnWords), any state. */
export function effectsOnWords(song: Song): EffectOnWords[] {
  return vocalFxOf(song).map((a) => {
    if (a.attachedTo.scope !== 'segment') throw new Error(`effectsOnWords: the vocal-fx artifact "${a.id}" is not attached to a section`);
    if (a.vocalFx === undefined) throw new Error(`effectsOnWords: the vocal-fx artifact "${a.id}" has no vocalFx`);
    return { segment: a.attachedTo.segment, effect: a.vocalFx.effect, words: a.vocalFx.words };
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

/** The sections whose lead take plays, each with that take's artifact id: what the brain's playingLeadTakes and the web
 *  (from its stale takes) both tell. */
export type PlayingTakes = ReadonlyMap<string, string>;

/** Every vocal-fx artifact of the song in `sections` (where moments are being placed: a placed moment only meets the
 *  effects of its own section) whose take is its section's playing lead take (`playing`), in any state, as the moment
 *  it was made on: what a placed moment may not overlap (or displaces, ExistingMoment). An effect whose take does not
 *  play (re-sung, stale, muted) is silent, and an old stutter never plays: neither is in the way. `exclude`: ids left
 *  out (the older effects being rendered again). `lines`: the lines of the playing sections. Other sections' effects
 *  are not read: one there whose words are no longer a line (its notes moved since) must not stop a placement here
 *  (owner's song 2026-12-12). */
export function existingMoments(song: Song, lines: readonly Line[], playing: PlayingTakes, exclude: ReadonlySet<string>, sections: ReadonlySet<string>): ExistingMoment[] {
  const out: ExistingMoment[] = [];
  for (const a of vocalFxOf(song)) {
    if (exclude.has(a.id) || a.vocalFx === undefined || isOldStutter(a.vocalFx)) continue;
    if (a.attachedTo.scope !== 'segment') throw new Error(`Add vocal FX: the vocal-fx artifact "${a.id}" is not attached to a section`);
    if (!sections.has(a.attachedTo.segment)) continue;
    const take = vocalFxTakeOf(song, a);
    if (take === undefined || playing.get(a.attachedTo.segment) !== take.id) continue;
    const m = fixedMoment({ id: a.id, segment: a.attachedTo.segment, ...a.vocalFx }, lines, song.bpm);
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
    if (!lines.some((l) => l.segment === c.segment)) {
      refused.push({ c, why: 'its lead take does not play (sing the section, or unmute its take)' });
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
