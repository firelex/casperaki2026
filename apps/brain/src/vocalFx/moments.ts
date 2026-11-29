// Add vocal FX: choosing the moments on the sung lead melody (docs/superpowers/specs/2026-11-29-vocal-fx-design.md §4).
// Pure: the sung lines of a song, the moments the melody itself suggests, the check of any moment (a language model's
// cue too) against the melody, and the choice of at most 10 moments with the best 6 ticked.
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
// Every end and gap is measured from where the voice really stops (Line.sungEnds, sung.ts): SoulX sings a phrase's
// last note up to a beat past its written end.

import { generatorParams, segmentType, sungMelodyOf, type SungNote, type VocalFxRejection } from '@casperaki/arrangement';
import { FX_XFADE_SEC, VOCAL_FX_EFFECTS, VOCAL_FX_MODE, type Song, type VocalFxEffect } from '@casperaki/song-schema';

import { TAKE_DELAY_MS } from '../sing/singTask.js';
import { sungEnds } from './sung.js';

/** A sung line: a run of notes of one section, split where the gap after a note is at least 1 beat (the rule of
 *  `endOfPhrase` in sung-melody.ts). `index` counts the section's lines from 0; `sectionBeats` is the section's length, `sectionStart` the beats of the
 *  song before it (every bar is 4 beats). `sungEnds[i]` is the beat where the voice stops singing `notes[i]` (sung.ts:
 *  at or after its written end). */
export type Line = { segment: string; index: number; notes: SungNote[]; sungEnds: number[]; text: string; sectionBeats: number; sectionStart: number };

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

/** A moment already in the song that a new run keeps (ticked and playing: owner 2026-11-29), as a candidate on its
 *  line (fixedMoment), with its artifact's id. chooseMoments counts it as chosen. */
export type FixedMoment = Candidate & { id: string };

/** A word of a line: its text (syllables joined) and its notes. */
export type Word = { text: string; firstNote: number; lastNote: number };

const EPS = 1e-6;
const BEATS_PER_BAR = 4;
/** Effects that cover a whole line; every other effect covers one word. Hard tune is heard only where the pitch
 *  changes (SoulX already sings a held note on its pitch, so snapping it changes nothing): it covers a line. */
export const LINE_EFFECTS: readonly VocalFxEffect[] = ['telephone', 'underwater', 'hardTune'];

/** hardTune: a line needs at least this many pitch changes (a note on another pitch than the note before it). */
export const MIN_PITCH_CHANGES = 2;
/** At most this many suggestions of one effect, and this many of them ticked (variety: owner 2026-11-29). */
export const MAX_PER_EFFECT = 3;
export const MAX_ON_PER_EFFECT = 2;
/** The effects the rules and the language model may suggest: every effect (owner 2026-11-29: band stop was dropped
 *  from the effects altogether). */
export const SUGGESTED_EFFECTS: readonly VocalFxEffect[] = VOCAL_FX_EFFECTS;

/** delayThrow, echo, reverbThrow and tapeStop: the gap after the line's last word; stutter: the gap before its word.
 *  In beats. */
export const THROW_GAP_BEATS = 1;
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

/** Ranking weights of the melody moments (builder's call, to be tuned by ear). A chorus's first word gets a reverse
 *  swell or a lead-in stutter, the two taking turns over the choruses; either outranks a line end's effect. */
export const ENTRY_STRENGTH = 2.5;
export const ENTRY_SECOND_STRENGTH = 2.25;
/** A lead-in stutter on another section's first word. */
const SECTION_STUTTER_STRENGTH = 1.25;
/** A line end's effect. On a line end where an echo fits, the echo has the turn (the owner asked for echoes,
 *  coordinator's ruling 2026-11-29). Elsewhere a delay throw, a reverb throw and a tape stop take turns over the line
 *  ends with a gap (LINE_END_EFFECTS, in song order). The one whose turn it is ranks by the gap, the others
 *  LINE_END_OTHER lower. */
export const LINE_END_EFFECTS: readonly VocalFxEffect[] = ['delayThrow', 'reverbThrow', 'tapeStop'];
const LINE_END_OTHER = 0.25;
const throwStrength = (gapBeats: number) => Math.min(gapBeats, 4) / 2;
/** Hard tune ranks by the line's pitch changes. */
const tuneStrength = (changes: number) => changes / 2;
/** wordStutter: the earlier in the line the stronger, a chorus line's above another's. */
const wordStutterStrength = (chorus: boolean, wordIndex: number) => Math.max(0.25, (chorus ? 1.75 : 1) - 0.25 * wordIndex);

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
/** Mirrors fx.py DELAY_BEATS and DELAY_REPEATS: a delay throw's echoes repeat every dotted 1/8 note, this many times,
 *  so its patch ends DELAY_REPEATS x DELAY_BEATS after the word's end. */
export const DELAY_BEATS = 0.75;
export const DELAY_REPEATS = 4;
/** Two replace effects of a section must be this far apart in score time: two crossfades, plus the onset slack. */
export const MIN_REPLACE_GAP_SEC = 2 * FX_XFADE_SEC + ONSET_SLACK_SEC;

export const MAX_SUGGESTIONS = 10;
export const MAX_ON = 6;

const end = (n: SungNote) => n.start + n.duration;
/** The pitch changes of notes first..last of a line: each note on another pitch than the one before it. */
export const pitchChanges = (line: Pick<Line, 'notes'>, first: number, last: number): number =>
  line.notes.slice(first + 1, last + 1).filter((n, i) => n.midi !== line.notes[first + i]!.midi).length;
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

/** The sung lines of the song, in song order (sections without a sung melody have none). Errors name a note without
 *  a word: effects are chosen on sung words. */
export function linesOf(song: Song): Line[] {
  const melody = sungMelodyOf(generatorParams(song).params);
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
    const sorted = sortedOf(section.name);
    for (const n of sorted) {
      if (n.word === undefined) throw new Error(`Add vocal FX: ${section.name}: the sung note at beat ${n.start} has no word (write the lyrics and sing the section first)`);
    }
    const sung = sungEnds(sorted, sectionBeats, restAfterOf(si));
    let run: SungNote[] = [];
    let runEnds: number[] = [];
    const flush = () => {
      const index = out.filter((l) => l.segment === section.name).length;
      out.push({ segment: section.name, index, notes: run, sungEnds: runEnds, text: lineWords({ notes: run }).map((w) => w.text).join(' '), sectionBeats, sectionStart: start });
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
  const next = sectionNotes(line.segment, lines).find((n) => n.start > line.notes[i]!.start + EPS);
  return next ? next.start : line.sectionBeats;
}

/** Beats of silence after the voice stops singing the line's note i, to the next note of the section or to the section
 *  end. */
const gapAfter = (line: Line, lines: readonly Line[], i: number): number => gapEnd(line, lines, i) - sungEnd(line, i);

/** The notes of every line in song time (beats from the song start): start and sung end. */
const songNotes = (lines: readonly Line[]) => lines.flatMap((l) => l.notes.map((n, i) => ({ segment: l.segment, start: l.sectionStart + n.start, sungEnd: l.sectionStart + sungEnd(l, i) })));

/** A word's sung length in beats: from its first note's start to where the voice stops its last note. */
const sungLength = (line: Line, c: Pick<Candidate, 'firstNote' | 'lastNote'>) => sungEnd(line, c.lastNote) - line.notes[c.firstNote]!.start;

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

/** The gap params the vocals service needs (fx.py GAP_PARAMS), in beats from the section start: an echo's copied
 *  words' start, the gap's start (the line's sung end) and end; a reverb throw's gap end. Errors name another effect. */
export function gapParams(c: Candidate, lines: readonly Line[]): { wordsStart?: number; gapStart?: number; gapEnd: number } {
  const line = lineOf(c, lines);
  const last = line.notes.length - 1;
  if (c.effect === 'reverbThrow') return { gapEnd: gapEnd(line, lines, last) };
  if (c.effect === 'echo') return { wordsStart: line.notes[echoFirstNote(c, lineWords(line))]!.start, gapStart: sungEnd(line, last), gapEnd: gapEnd(line, lines, last) };
  throw new Error(`gapParams: a ${c.effect} has no gap params (only an echo and a reverb throw do)`);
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

/** Null when the candidate's effect fits the melody, otherwise why not (for the step text). Errors name a candidate
 *  that points at no line or notes of the song, an effect that is not suggested, and an echo without its word count. */
export function fitsMelody(c: Candidate, lines: readonly Line[], bpm: number): string | null {
  if (!(bpm > 0)) throw new Error(`fitsMelody: the tempo must be positive, got ${bpm}`);
  echoBound(c);
  const line = lineOf(c, lines);
  const last = line.notes.length - 1;
  if (!Number.isInteger(c.firstNote) || !Number.isInteger(c.lastNote) || c.firstNote < 0 || c.lastNote > last || c.firstNote > c.lastNote) {
    throw new Error(`Add vocal FX: a moment on ${c.segment} line ${c.line} names notes ${c.firstNote}-${c.lastNote}, but the line has notes 0-${last}`);
  }
  const first = line.notes[c.firstNote]!;
  const beatSec = 60 / bpm;
  // the service may start a replace span ONSET_SLACK_SEC early, and its crossfade handle before that must lie in the take
  if (VOCAL_FX_MODE[c.effect] === 'replace' && first.start * beatSec < ONSET_SLACK_SEC + FX_XFADE_SEC - EPS) {
    return `a ${c.effect} needs ${(ONSET_SLACK_SEC + FX_XFADE_SEC).toFixed(2)} s before its first word inside the section, and the word at beat ${first.start} has ${(first.start * beatSec).toFixed(3)} s`;
  }
  if (LINE_EFFECTS.includes(c.effect)) {
    if (c.firstNote !== 0 || c.lastNote !== last) return `${c.effect} covers a whole line, not notes ${c.firstNote}-${c.lastNote} of it`;
    if (c.effect !== 'hardTune') return null;
    const changes = pitchChanges(line, 0, last);
    if (changes < MIN_PITCH_CHANGES) return `a hard tune is heard where the pitch changes, and needs a line with at least ${MIN_PITCH_CHANGES} changes; this one has ${changes}`;
    // the service may find the line's start ONSET_LATE_SEC late: the line must still last after it
    const length = sungLength(line, c);
    return length * beatSec > ONSET_LATE_SEC + EPS ? null : `a hard tune needs a line sung for more than ${ONSET_LATE_SEC.toFixed(2)} s, and this one lasts ${(length * beatSec).toFixed(3)} s`;
  }
  const words = lineWords(line);
  const wi = words.findIndex((w) => w.firstNote === c.firstNote && w.lastNote === c.lastNote);
  if (wi < 0) return `${c.effect} covers one whole word, not notes ${c.firstNote}-${c.lastNote} of the line`;
  const isLineEnd = wi === words.length - 1;
  const lineEndGap = () => {
    const after = gapAfter(line, lines, c.lastNote);
    return after >= THROW_GAP_BEATS - EPS ? null : `needs a gap of at least 1 beat after the word, and this one has ${after} beats after the voice stops`;
  };
  switch (c.effect) {
    case 'stutter': {
      const syllables = c.lastNote - c.firstNote + 1;
      if (bpm > STUTTER_MAX_BPM + EPS) return `a lead-in stutter needs a 1/16 note at least as long as its ${STUTTER_SLICE_SEC} s slice: at most ${STUTTER_MAX_BPM} bpm, and the song is at ${bpm}`;
      if (syllables > 2) return `a lead-in stutter needs a word of 1 or 2 syllables, and this one has ${syllables}`;
      if (Math.abs(first.start * 2 - Math.round(first.start * 2)) > EPS) return `a lead-in stutter needs a word starting on a beat or half beat, and this one starts at beat ${first.start}`;
      // its slices are cut from the word's start, which may be found ONSET_LATE_SEC late
      if (sungLength(line, c) * beatSec < STUTTER_SLICE_SEC + ONSET_LATE_SEC - EPS) return `a lead-in stutter needs a word sung for at least ${(STUTTER_SLICE_SEC + ONSET_LATE_SEC).toFixed(2)} s, its slice`;
      // an add patch over the beat before the word, which may lie in the previous section (song time): that beat must
      // be silent in the takes, the sung extension included, even when the service starts it ONSET_SLACK_SEC early
      const word = line.sectionStart + first.start;
      const need = STUTTER_GAP_BEATS + (ONSET_SLACK_SEC * bpm) / 60;
      const prev = songNotes(lines)
        .filter((x) => x.start < word - EPS)
        .reduce<{ segment: string; sungEnd: number } | undefined>((m, x) => (m === undefined || x.sungEnd > m.sungEnd ? x : m), undefined);
      if (prev !== undefined && word - prev.sungEnd < need - EPS) {
        return `a lead-in stutter needs a beat plus ${ONSET_SLACK_SEC.toFixed(2)} s without singing before the word, and this one has ${word - prev.sungEnd} beats after the voice stops${prev.segment !== line.segment ? ' (in the section before)' : ''}`;
      }
      if (word - need < -EPS) return `a lead-in stutter fills the beat before the word, and the word at beat ${first.start} of the song's first section leaves no beat before the song starts`;
      return null;
    }
    case 'wordStutter': {
      if (bpm > WORD_STUTTER_MAX_BPM + EPS) return `a stutter's slices must end before the next one starts: at most ${Math.floor(WORD_STUTTER_MAX_BPM)} bpm, and the song is at ${bpm}`;
      const syllables = line.notes.slice(c.firstNote, c.lastNote + 1).filter((x) => x.word !== '-').length;
      const length = sungLength(line, c);
      if (syllables < 2 && length < WORD_STUTTER_ONE_SYLLABLE_BEATS - EPS) return `a stutter needs a word of at least 2 syllables, or one lasting at least a beat, and this one has 1 syllable sung for ${length} beats`;
      // the word's notes as sent to the service: the first ends where the voice stops singing it
      const firstLen = sungEnd(line, c.firstNote) - first.start;
      if (firstLen < WORD_STUTTER_FIRST_NOTE_BEATS - EPS) return `a stutter needs a word whose first note lasts at least half a beat, and this one's lasts ${firstLen} beats`;
      return wordStutterRefusal(firstLen * beatSec, length * beatSec, beatSec);
    }
    case 'delayThrow': {
      const gap = lineEndGap();
      return gap === null ? null : `a delay throw ${gap}`;
    }
    case 'echo': {
      if (!isLineEnd) return 'an echo goes on the last word of a line (it copies the line\'s last words into the gap after it)';
      const gap = lineEndGap();
      if (gap !== null) return `an echo ${gap}`;
      if (echoWordsThatFit({ ...c, echoWords: 1 }, lines, bpm) === 0) {
        const end = echoEnd(line, words, 1, bpm);
        return `an echo of 1 word needs ${(end - sungEnd(line, c.lastNote)).toFixed(2)} beats after the voice stops for its copy (moved to the next 1/8 note), and the gap ends at beat ${gapEnd(line, lines, c.lastNote)}`;
      }
      return null;
    }
    case 'reverbThrow': {
      if (!isLineEnd) return 'a reverb throw goes on the last word of a line';
      const gap = lineEndGap();
      return gap === null ? null : `a reverb throw ${gap}`;
    }
    case 'tapeStop': {
      if (!isLineEnd) return 'a tape stop goes on the last word of a line';
      const gap = lineEndGap();
      if (gap !== null) return `a tape stop ${gap}`;
      // its patch runs half a beat (at least RELEASE_SEC) past the word: inside the gap
      const runOn = tapeStopRunOn(bpm);
      const after = gapAfter(line, lines, c.lastNote);
      if (after < runOn - EPS) return `a tape stop runs ${runOn.toFixed(2)} beats past the word, and this one has ${after} beats after the voice stops`;
      const length = sungLength(line, c);
      if (!tapeStopWordFits(length, bpm)) return `a tape stop needs a word of at least half a beat plus ${ONSET_LATE_SEC.toFixed(2)} s, and this one is sung for ${length} beats`;
      return null;
    }
    case 'reverseSwell':
      if (wi !== 0) return 'a reverse swell rises into the first word of a line';
      if (Math.abs(first.start / 4 - Math.round(first.start / 4)) > EPS) return `a reverse swell rises into a word on a bar's first beat, and this one starts at beat ${first.start}`;
      // it ends at the word's onset as found, which may be ONSET_SLACK_SEC early (extent)
      if (line.sectionStart + first.start - SWELL_BEATS - (ONSET_SLACK_SEC * bpm) / 60 < -EPS) return `a reverse swell rises through the ${SWELL_BEATS} beats before the word, and the word at beat ${first.start} of the song's first section leaves no room before the song starts`;
      return null;
    default:
      throw new Error(`fitsMelody: no rule for the effect "${c.effect}"`);
  }
}

/** Beats a tape stop's patch runs past its word's sung end. */
const tapeStopRunOn = (bpm: number) => Math.max(TAPE_STOP_SOURCE_BEATS, (RELEASE_SEC * bpm) / 60);

/** The moments the melody suggests (spec §4 and the add-on's "Who suggests what"): lines whose pitch changes most (hard
 *  tune); line ends before a gap (a delay throw, an echo of as many words as fit, a reverb throw, a tape stop, taking
 *  turns); a chorus's first word after another section (a reverse swell or a lead-in stutter, taking turns over the
 *  choruses), another section's first word (lead-in stutter); the earliest word of a line that fits a word stutter.
 *  Not checked here against what the service needs, except to choose among a line's words: chooseMoments runs
 *  fitsMelody on every candidate. */
export function melodyCandidates(song: Song, lines: readonly Line[]): Candidate[] {
  const out: Candidate[] = [];
  const add = (line: Line, w: Word, effect: VocalFxEffect, strength: number, reason: string, extra: Partial<Candidate> = {}) =>
    out.push({ segment: line.segment, line: line.index, firstNote: w.firstNote, lastNote: w.lastNote, effect, reason, source: 'melody', strength, ...extra });
  const order = song.songStructure.map((s) => s.name);
  let lineEnds = 0;
  let choruses = 0;
  for (const line of lines) {
    const words = lineWords(line);
    const all: Word = { text: line.text, firstNote: 0, lastNote: line.notes.length - 1 };
    const changes = pitchChanges(line, 0, line.notes.length - 1);
    if (changes >= MIN_PITCH_CHANGES) add(line, all, 'hardTune', tuneStrength(changes), `The melody changes note ${changes} times in this line.`);

    const lastWord = words.at(-1)!;
    const after = gapAfter(line, lines, line.notes.length - 1);
    if (after >= THROW_GAP_BEATS - EPS) {
      const probe: Candidate = { segment: line.segment, line: line.index, firstNote: lastWord.firstNote, lastNote: lastWord.lastNote, effect: 'echo', reason: '', source: 'melody', strength: 0, echoWords: MAX_ECHO_WORDS };
      const fit = echoWordsThatFit(probe, lines, song.bpm);
      let turn: VocalFxEffect = 'echo';
      if (fit === 0) {
        turn = LINE_END_EFFECTS[lineEnds % LINE_END_EFFECTS.length]!;
        lineEnds++;
      }
      const strength = (e: VocalFxEffect) => throwStrength(after) - (e === turn ? 0 : LINE_END_OTHER);
      const space = `The line ends with ${after} beats of space after it.`;
      add(line, lastWord, 'delayThrow', strength('delayThrow'), space);
      if (fit > 0) add(line, lastWord, 'echo', strength('echo'), `${space} An echo answers its last ${fit === 1 ? 'word' : `${fit} words`}.`, { echoWords: MAX_ECHO_WORDS });
      add(line, lastWord, 'reverbThrow', strength('reverbThrow'), space);
      if (tapeStopWordFits(sungLength(line, lastWord), song.bpm)) add(line, lastWord, 'tapeStop', strength('tapeStop'), space);
    }

    const sectionIndex = order.indexOf(line.segment);
    const chorus = segmentType(line.segment) === 'chorus';
    if (line.index === 0 && chorus && sectionIndex > 0) {
      const swellFirst = choruses % 2 === 0;
      choruses++;
      add(line, words[0]!, 'reverseSwell', swellFirst ? ENTRY_STRENGTH : ENTRY_SECOND_STRENGTH, 'The first word of a chorus.');
      add(line, words[0]!, 'stutter', swellFirst ? ENTRY_SECOND_STRENGTH : ENTRY_STRENGTH, 'The first word of a chorus.');
    } else if (line.index === 0) {
      add(line, words[0]!, 'stutter', SECTION_STUTTER_STRENGTH, 'The first word of a section.');
    }

    const wi = words.findIndex((w) => fitsMelody({ segment: line.segment, line: line.index, firstNote: w.firstNote, lastNote: w.lastNote, effect: 'wordStutter', reason: '', source: 'melody', strength: 0 }, lines, song.bpm) === null);
    if (wi >= 0) add(line, words[wi]!, 'wordStutter', wordStutterStrength(chorus, wi), `A word near the start of a ${chorus ? 'chorus ' : ''}line to stress.`);
  }
  return out;
}

/** The beats of the song a moment takes: its notes as sung, plus the beat (and the onset slack) a lead-in stutter fills
 *  before its word, the SWELL_BEATS (and the onset slack: the swell ends at the onset as found) before a reverse
 *  swell's word, the half beat (at least RELEASE_SEC) a tape stop runs past its word, a delay throw's echoes after its
 *  word, an echo's copied words and the gap after its line, and a reverb throw's ring to the gap's end. `againstAdd`:
 *  measured against another add effect, an echo and a reverb throw take what they really sound over, under the next
 *  line too: an echo to its copy's latest end plus ECHO_TAIL_SEC (not the gap's end: the silent rest of the gap is
 *  free), a reverb throw to REVERB_THROW_OVERHANG_SEC past the gap's end (two add effects would pile up there; a
 *  replace effect under the ring does not clash). */
function extent(c: Candidate, lines: readonly Line[], bpm: number, againstAdd = false): [number, number] {
  const line = lineOf(c, lines);
  const from = line.sectionStart + line.notes[c.firstNote]!.start;
  const to = line.sectionStart + sungEnd(line, c.lastNote);
  const beatsOf = (sec: number) => (sec * bpm) / 60;
  if (c.effect === 'stutter') return [from - STUTTER_GAP_BEATS - beatsOf(ONSET_SLACK_SEC), to];
  if (c.effect === 'reverseSwell') return [from - SWELL_BEATS - beatsOf(ONSET_SLACK_SEC), to];
  if (c.effect === 'tapeStop') return [from, to + tapeStopRunOn(bpm)];
  if (c.effect === 'delayThrow') return [from, to + DELAY_REPEATS * DELAY_BEATS];
  const gap = line.sectionStart + gapEnd(line, lines, c.lastNote);
  if (c.effect === 'echo') {
    const words = lineWords(line);
    const ring = line.sectionStart + echoEnd(line, words, echoBound(c), bpm) + beatsOf(ECHO_TAIL_SEC);
    return [line.sectionStart + line.notes[echoFirstNote(c, words)]!.start, againstAdd ? ring : gap];
  }
  if (c.effect === 'reverbThrow') return [from, gap + (againstAdd ? beatsOf(REVERB_THROW_OVERHANG_SEC) : 0)];
  return [from, to];
}

/** An entry effect: a reverse swell or a lead-in stutter into a chorus's first word. It ranks in a tier of its own,
 *  ahead of every other moment, so a line end of the section before yields to it (review ruling 2026-11-29). */
export const isEntry = (c: Pick<Candidate, 'segment' | 'line' | 'firstNote' | 'effect'>): boolean =>
  (c.effect === 'reverseSwell' || c.effect === 'stutter') && c.line === 0 && c.firstNote === 0 && segmentType(c.segment) === 'chorus';

/** Entry effects first (isEntry: the model's, then the melody's by strength), then lyric cues (in the model's order),
 *  then melody moments by strength; within each tier, spread across the sections (round robin, sections in order of
 *  their best moment). */
function rank(cands: readonly Candidate[]): Candidate[] {
  const spread = (tier: Candidate[]) => {
    const queues = new Map<string, Candidate[]>();
    for (const c of tier) (queues.get(c.segment) ?? queues.set(c.segment, []).get(c.segment)!).push(c);
    const out: Candidate[] = [];
    for (let round = 0; out.length < tier.length; round++) for (const q of queues.values()) if (q[round]) out.push(q[round]!);
    return out;
  };
  const entries = [...cands.filter((c) => isEntry(c) && c.source === 'lyrics'), ...cands.filter((c) => isEntry(c) && c.source === 'melody').sort((a, b) => b.strength - a.strength)];
  const lyrics = cands.filter((c) => !isEntry(c) && c.source === 'lyrics');
  const melody = cands.filter((c) => !isEntry(c) && c.source === 'melody').sort((a, b) => b.strength - a.strength);
  return [...spread(entries), ...spread(lyrics), ...spread(melody)];
}

/** Why a candidate is dropped when the person rejected the same effect on the same words in that section. */
export const REJECTED_BEFORE = 'you rejected this before';

/**
 * The moments to suggest: every candidate checked against the melody (fitsMelody) and against the effects the person
 * rejected (`rejected`: the same section, effect and words, an echo's words being the most of them that fit), then
 * taken in rank order (entry effects, lyric cues, then strength, spread across sections) after the moments kept from
 * an earlier run (`fixed`: already chosen and ticked, not checked again), dropping one on a line that already has an
 * effect, one past MAX_PER_EFFECT of its effect, one that overlaps another (replace effects of a section also keep
 * MIN_REPLACE_GAP_SEC apart), and all after the 10th, the kept ones counting in every rule. The first 6 are ticked
 * (`on`, tickMoments, the kept ones first). `chosen` holds the new moments in song order, each with its `rank` (0
 * first, after the kept ones) and its line's `position` (tickMoments); `kept` names the kept ones with their positions;
 * `dropped` names why each was left out.
 */
export function chooseMoments(
  cands: readonly Candidate[],
  lines: readonly Line[],
  bpm: number,
  opts: { readonly fixed?: readonly FixedMoment[]; readonly rejected?: readonly VocalFxRejection[] } = {},
): {
  chosen: (Candidate & { on: boolean; rank: number; position: number })[];
  dropped: { c: Candidate; why: string }[];
  kept: { id: string; effect: VocalFxEffect; position: number }[];
} {
  if (!(bpm > 0)) throw new Error(`chooseMoments: the tempo must be positive, got ${bpm}`);
  const beatSec = 60 / bpm;
  const fixed = opts.fixed ?? [];
  const rejected = opts.rejected ?? [];
  const dropped: { c: Candidate; why: string }[] = [];
  const fitting: Candidate[] = [];
  for (const c of cands) {
    const why = fitsMelody(c, lines, bpm);
    if (why !== null) {
      dropped.push({ c, why });
      continue;
    }
    // an echo copies the most of its words that fit (its echoWords is the most it may copy)
    const fitted = c.effect === 'echo' ? { ...c, echoWords: echoWordsThatFit(c, lines, bpm) } : c;
    const words = momentWords(fitted, lines);
    if (rejected.some((r) => r.segment === c.segment && r.effect === c.effect && r.words === words)) dropped.push({ c: fitted, why: REJECTED_BEFORE });
    else fitting.push(fitted);
  }
  const isFixed = new Set<Candidate>(fixed);
  const kept: Candidate[] = [...fixed];
  for (const c of rank(fitting)) {
    if (kept.length >= MAX_SUGGESTIONS) {
      dropped.push({ c, why: `at most ${MAX_SUGGESTIONS} effects are suggested per song` });
      continue;
    }
    const same = kept.find((k) => k.segment === c.segment && k.line === c.line);
    if (same) {
      dropped.push({ c, why: isFixed.has(same) ? 'an effect you kept is on this line' : 'another effect on this line ranks higher' });
      continue;
    }
    if (kept.filter((k) => k.effect === c.effect).length >= MAX_PER_EFFECT) {
      dropped.push({ c, why: `at most ${MAX_PER_EFFECT} ${c.effect} effects are suggested per song` });
      continue;
    }
    // in song time, across section boundaries; replace pairs split the same take only within a section
    const clash = kept.find((k) => {
      const [a0, a1] = extent(c, lines, bpm, VOCAL_FX_MODE[k.effect] === 'add');
      const [b0, b1] = extent(k, lines, bpm, VOCAL_FX_MODE[c.effect] === 'add');
      const gapBeats = Math.max(b0 - a1, a0 - b1);
      if (k.segment === c.segment && VOCAL_FX_MODE[c.effect] === 'replace' && VOCAL_FX_MODE[k.effect] === 'replace') return gapBeats * beatSec < MIN_REPLACE_GAP_SEC - EPS;
      return gapBeats < -EPS;
    });
    if (clash) {
      // a line end that clashes with an entry effect yields to it; the line's other effects are still tried (they come
      // later in the rank order)
      const which = isFixed.has(clash) ? ', which you kept' : isEntry(clash) ? ', which leads into the chorus' : '';
      dropped.push({ c, why: `too close to the ${clash.effect} on "${momentWords(clash, lines)}"${which}` });
      continue;
    }
    kept.push(c);
  }
  const position = (c: Candidate) => lines.findIndex((l) => l.segment === c.segment && l.index === c.line);
  const on = tickMoments(kept, position, new Set(fixed));
  const chosen = kept
    .map((c, rank) => ({ c, rank }))
    .filter(({ c }) => !isFixed.has(c))
    .map(({ c, rank }) => ({ ...c, on: on.has(c), rank, position: position(c) }))
    .sort((a, b) => a.position - b.position || a.firstNote - b.firstNote);
  return { chosen, dropped, kept: fixed.map((f) => ({ id: f.id, effect: f.effect, position: position(f) })) };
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
  const shapes: Candidate[] = [];
  for (const line of lines.filter((l) => l.segment === fx.segment)) {
    const words = lineWords(line);
    const base = { segment: line.segment, line: line.index, effect: fx.effect, reason: 'kept', source: 'melody' as const, strength: 0 };
    if (LINE_EFFECTS.includes(fx.effect)) shapes.push({ ...base, firstNote: 0, lastNote: line.notes.length - 1 });
    else if (fx.effect === 'echo') {
      const last = words.at(-1)!;
      for (let k = 1; k <= Math.min(MAX_ECHO_WORDS, words.length); k++) shapes.push({ ...base, firstNote: last.firstNote, lastNote: last.lastNote, echoWords: k });
    } else for (const w of words) shapes.push({ ...base, firstNote: w.firstNote, lastNote: w.lastNote });
  }
  const matching = shapes.filter((c) => momentWords(c, lines) === fx.words);
  if (matching.length === 0) {
    throw new Error(`Add vocal FX: the kept ${fx.effect} on "${fx.words}" in ${fx.segment} (${fx.id}) matches no sung line of the section any more: untick or reject it, then run Add vocal FX again`);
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

/**
 * The moments ticked by default: `already` (ticked before), then the others in rank order (`ranked`, best first) up to
 * MAX_ON, skipping one whose line is next to a ticked one's and one whose effect already has MAX_ON_PER_EFFECT ticked.
 * `positionOf` is a moment's line's index among the song's sung lines in song order, so a section's last line and the
 * next section's first line are next to each other too.
 */
export function tickMoments<T extends { readonly effect: VocalFxEffect }>(ranked: readonly T[], positionOf: (m: T) => number, already: ReadonlySet<T> = new Set()): Set<T> {
  const on = new Set<T>(already);
  for (const m of ranked) {
    if (on.size >= MAX_ON) break;
    if (on.has(m)) continue;
    const at = positionOf(m);
    if (!(at >= 0)) throw new Error(`tickMoments: a moment has no line position (${at})`);
    if ([...on].some((t) => Math.abs(positionOf(t) - at) === 1)) continue;
    if ([...on].filter((t) => t.effect === m.effect).length >= MAX_ON_PER_EFFECT) continue;
    on.add(m);
  }
  return on;
}
