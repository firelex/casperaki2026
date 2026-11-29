// Add vocal FX: choosing the moments on the sung lead melody (docs/superpowers/specs/2026-11-29-vocal-fx-design.md §4).
// Pure: the sung lines of a song, the moments the melody itself suggests, the check of any moment (a language model's
// cue too) against the melody, and the choice of at most 10 moments with the best 6 ticked.
//
// Beats are counted from the section start, as SungNote does. Note indices (firstNote, lastNote) are indices into the
// line's notes. A word effect covers all the notes of one word; a line effect (telephone, underwater) covers the whole
// line. The vocals service (apps/models/services/vocals/pipeline/fx.py) fails the whole task on a moment it cannot
// render. Checked here first, allowing for the service moving a word's start by its onset search: a replace effect's
// span (with its crossfade handle) must start inside the take; a stutter's extra beat too; a tape stop's word must
// still hold the half beat it slows; two replace spans of a section must leave room for both crossfades. Other
// refusals of the service (a silent span, notes that do not match the take) depend on the audio and are not checked.

import { generatorParams, segmentType, sungMelodyOf, type SungNote } from '@casperaki/arrangement';
import { FX_XFADE_SEC, VOCAL_FX_MODE, type Song, type VocalFxEffect } from '@casperaki/song-schema';

/** A sung line: a run of notes of one section, split where the gap after a note is at least 1 beat (the rule of
 *  `endOfPhrase` in sung-melody.ts). `index` counts the section's lines from 0; `sectionBeats` is the section's length, `sectionStart` the beats of the
 *  song before it (every bar is 4 beats). */
export type Line = { segment: string; index: number; notes: SungNote[]; text: string; sectionBeats: number; sectionStart: number };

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
};

/** A word of a line: its text (syllables joined) and its notes. */
export type Word = { text: string; firstNote: number; lastNote: number };

const EPS = 1e-6;
const BEATS_PER_BAR = 4;
/** Effects that cover a whole line; every other effect covers one word. */
export const LINE_EFFECTS: readonly VocalFxEffect[] = ['telephone', 'underwater'];

/** hardTune: a held note of at least this many beats, or a jump of at least this many semitones. */
export const HELD_BEATS = 1.5;
export const JUMP_SEMITONES = 7;
/** delayThrow and stutter: the gap after (before) the word, in beats. */
export const THROW_GAP_BEATS = 1;
export const STUTTER_GAP_BEATS = 1;
/** tapeStop: the vocal gap to the section end, and the least length of the word (the service slows its last half beat,
 *  which then lasts a whole beat: half a beat past the word's end). */
export const TAPE_STOP_GAP_BEATS = 4;
export const TAPE_STOP_SOURCE_BEATS = 0.5;
/** reverseSwell: the swell rises over this many beats before the word (fx.py SWELL_BEATS). */
export const SWELL_BEATS = 2;
/** Ranking weights of the melody moments (builder's call, to be tuned by ear). */
export const SWELL_STRENGTH = 2;
const throwStrength = (gapBeats: number) => Math.min(gapBeats, 4) / 2;
const tapeStopStrength = (gapBeats: number) => Math.min(gapBeats, 8) / 4;

/** Mirrors fx.py ONSET_SEARCH_S and ONSET_LEAD_S (apps/models/services/vocals/pipeline/fx.py): the service looks for
 *  each word's start up to ONSET_SEARCH_SEC either side of the score and starts the span ONSET_LEAD_SEC before the
 *  onset found. */
export const ONSET_SEARCH_SEC = 0.08;
export const ONSET_LEAD_SEC = 0.03;
/** A span may start this much earlier than the score. */
export const ONSET_SLACK_SEC = ONSET_SEARCH_SEC + ONSET_LEAD_SEC;
/** ...and this much later. */
export const ONSET_LATE_SEC = ONSET_SEARCH_SEC - ONSET_LEAD_SEC;
/** Mirrors fx.py DELAY_BEATS and DELAY_REPEATS: a delay throw's echoes repeat every dotted 1/8 note, this many times,
 *  so its patch ends DELAY_REPEATS x DELAY_BEATS after the word's end. */
export const DELAY_BEATS = 0.75;
export const DELAY_REPEATS = 4;
/** Two replace effects of a section must be this far apart in score time: two crossfades, plus the onset slack. */
export const MIN_REPLACE_GAP_SEC = 2 * FX_XFADE_SEC + ONSET_SLACK_SEC;

export const MAX_SUGGESTIONS = 10;
export const MAX_ON = 6;

const end = (n: SungNote) => n.start + n.duration;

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
  const out: Line[] = [];
  let sectionStart = 0;
  for (const section of song.songStructure) {
    const notes = melody[section.name];
    const start = sectionStart;
    sectionStart += section.bars.length * BEATS_PER_BAR;
    if (!notes) continue;
    const sorted = [...notes].sort((a, b) => a.start - b.start);
    for (const n of sorted) {
      if (n.word === undefined) throw new Error(`Add vocal FX: ${section.name}: the sung note at beat ${n.start} has no word (write the lyrics and sing the section first)`);
    }
    let run: SungNote[] = [];
    const flush = () => {
      const index = out.filter((l) => l.segment === section.name).length;
      out.push({ segment: section.name, index, notes: run, text: lineWords({ notes: run }).map((w) => w.text).join(' '), sectionBeats: section.bars.length * BEATS_PER_BAR, sectionStart: start });
      run = [];
    };
    sorted.forEach((n, i) => {
      run.push(n);
      const next = sorted[i + 1];
      if (next === undefined || next.start - end(n) >= 1 - EPS) flush();
    });
  }
  return out;
}

function lineOf(c: Pick<Candidate, 'segment' | 'line'>, lines: readonly Line[]): Line {
  const line = lines.find((l) => l.segment === c.segment && l.index === c.line);
  if (!line) throw new Error(`Add vocal FX: a moment names ${c.segment} line ${c.line}, which is not a sung line of the song`);
  return line;
}

/** The words the list shows: the word, or the whole line for a line effect. */
export function momentWords(c: Candidate, lines: readonly Line[]): string {
  const line = lineOf(c, lines);
  if (LINE_EFFECTS.includes(c.effect)) return line.text;
  return lineWords(line)
    .filter((w) => w.firstNote >= c.firstNote && w.lastNote <= c.lastNote)
    .map((w) => w.text)
    .join(' ');
}

/** The notes of the section after (before) a beat, over all its lines. */
const sectionNotes = (segment: string, lines: readonly Line[]) => lines.filter((l) => l.segment === segment).flatMap((l) => l.notes);

/** Beats of silence after the note ending at `at` to the next note of the section, or to the section end. */
function gapAfter(line: Line, lines: readonly Line[], at: number): number {
  const next = sectionNotes(line.segment, lines).find((n) => n.start >= at - EPS);
  return (next ? next.start : line.sectionBeats) - at;
}

/** Beats of silence before `at` back to the previous note of the section; undefined when none comes before. */
function gapBefore(line: Line, lines: readonly Line[], at: number): number | undefined {
  const prev = sectionNotes(line.segment, lines).filter((n) => n.start < at - EPS).at(-1);
  return prev ? at - end(prev) : undefined;
}

/** Null when the candidate's effect fits the melody, otherwise why not (for the step text). Errors name a candidate
 *  that points at no line or notes of the song. */
export function fitsMelody(c: Candidate, lines: readonly Line[], bpm: number): string | null {
  if (!(bpm > 0)) throw new Error(`fitsMelody: the tempo must be positive, got ${bpm}`);
  const line = lineOf(c, lines);
  const last = line.notes.length - 1;
  if (!Number.isInteger(c.firstNote) || !Number.isInteger(c.lastNote) || c.firstNote < 0 || c.lastNote > last || c.firstNote > c.lastNote) {
    throw new Error(`Add vocal FX: a moment on ${c.segment} line ${c.line} names notes ${c.firstNote}-${c.lastNote}, but the line has notes 0-${last}`);
  }
  const first = line.notes[c.firstNote]!;
  const lastNote = line.notes[c.lastNote]!;
  const beatSec = 60 / bpm;
  // the service may start the span ONSET_SLACK_SEC early, and its crossfade handle before that must lie in the take
  // (a stutter is measured from its extra beat, below)
  if (VOCAL_FX_MODE[c.effect] === 'replace' && c.effect !== 'stutter' && first.start * beatSec < ONSET_SLACK_SEC + FX_XFADE_SEC - EPS) {
    return `a ${c.effect} needs ${(ONSET_SLACK_SEC + FX_XFADE_SEC).toFixed(2)} s before its first word inside the section, and the word at beat ${first.start} has ${(first.start * beatSec).toFixed(3)} s`;
  }
  if (LINE_EFFECTS.includes(c.effect)) {
    return c.firstNote === 0 && c.lastNote === last ? null : `${c.effect} covers a whole line, not notes ${c.firstNote}-${c.lastNote} of it`;
  }
  const words = lineWords(line);
  const wi = words.findIndex((w) => w.firstNote === c.firstNote && w.lastNote === c.lastNote);
  if (wi < 0) return `${c.effect} covers one whole word, not notes ${c.firstNote}-${c.lastNote} of the line`;
  switch (c.effect) {
    case 'stutter': {
      const syllables = c.lastNote - c.firstNote + 1;
      if (syllables > 2) return `a stutter needs a word of 1 or 2 syllables, and this one has ${syllables}`;
      if (Math.abs(first.start * 2 - Math.round(first.start * 2)) > EPS) return `a stutter needs a word starting on a beat or half beat, and this one starts at beat ${first.start}`;
      const before = gapBefore(line, lines, first.start);
      if (before !== undefined && before < STUTTER_GAP_BEATS - EPS) return `a stutter needs a gap of at least 1 beat before the word, and this one has ${before} beats`;
      if ((first.start - STUTTER_GAP_BEATS) * beatSec < ONSET_SLACK_SEC + FX_XFADE_SEC - EPS) {
        return `a stutter fills the beat before the word, and the word at beat ${first.start} leaves no full beat after the section start`;
      }
      return null;
    }
    case 'delayThrow': {
      const after = gapAfter(line, lines, end(lastNote));
      return after >= THROW_GAP_BEATS - EPS ? null : `a delay throw needs a gap of at least 1 beat after the word, and this one has ${after} beats`;
    }
    case 'tapeStop': {
      const isLast = lines.filter((l) => l.segment === c.segment).at(-1) === line && wi === words.length - 1;
      if (!isLast) return 'a tape stop goes on the last word of the section';
      const after = line.sectionBeats - end(lastNote);
      if (after < TAPE_STOP_GAP_BEATS - EPS) return `a tape stop needs ${TAPE_STOP_GAP_BEATS} beats without singing to the section end, and this word has ${after}`;
      const length = line.notes.slice(c.firstNote, c.lastNote + 1).reduce((a, n) => a + n.duration, 0);
      if (!tapeStopWordFits(length, bpm)) return `a tape stop needs a word of at least half a beat plus ${ONSET_LATE_SEC.toFixed(2)} s, and this one lasts ${length} beats`;
      return null;
    }
    case 'reverseSwell':
      return wi === 0 ? null : 'a reverse swell rises into the first word of a line';
    case 'hardTune':
      return null;
    default:
      throw new Error(`fitsMelody: no rule for the effect "${c.effect}"`);
  }
}

/** The moments the melody suggests (spec §4): held notes and big jumps (hard tune), line ends before a gap (delay
 *  throw), a chorus's first word after another section (reverse swell), a section's last word before a long vocal gap
 *  (tape stop). Not checked here against what the service needs (a word too near the section start): chooseMoments
 *  runs fitsMelody on every candidate. */
export function melodyCandidates(song: Song, lines: readonly Line[]): Candidate[] {
  const out: Candidate[] = [];
  const add = (line: Line, w: Word, effect: VocalFxEffect, strength: number, reason: string) =>
    out.push({ segment: line.segment, line: line.index, firstNote: w.firstNote, lastNote: w.lastNote, effect, reason, source: 'melody', strength });
  const order = song.songStructure.map((s) => s.name);
  for (const line of lines) {
    const words = lineWords(line);
    const wordOf = (note: number) => words.find((w) => w.firstNote <= note && note <= w.lastNote)!;
    // hard tune: the strongest reason per word
    const tune = new Map<Word, { strength: number; reason: string }>();
    const offer = (w: Word, strength: number, reason: string) => {
      const had = tune.get(w);
      if (!had || strength > had.strength) tune.set(w, { strength, reason });
    };
    line.notes.forEach((note, i) => {
      if (note.duration >= HELD_BEATS - EPS) offer(wordOf(i), note.duration, `A note held for ${note.duration} beats.`);
      const prev = line.notes[i - 1];
      if (prev) {
        const jump = Math.abs(note.midi - prev.midi);
        if (jump >= JUMP_SEMITONES) offer(wordOf(i), jump / 4, `A jump of ${jump} semitones.`);
      }
    });
    for (const [w, t] of tune) add(line, w, 'hardTune', t.strength, t.reason);

    const lastWord = words.at(-1)!;
    const after = gapAfter(line, lines, end(line.notes.at(-1)!));
    if (after >= THROW_GAP_BEATS - EPS) add(line, lastWord, 'delayThrow', throwStrength(after), `The line ends with ${after} beats of space after it.`);

    const sectionIndex = order.indexOf(line.segment);
    if (line.index === 0 && segmentType(line.segment) === 'chorus' && sectionIndex > 0) {
      add(line, words[0]!, 'reverseSwell', SWELL_STRENGTH, 'The first word of a chorus.');
    }

    const isLastLine = lines.filter((l) => l.segment === line.segment).at(-1) === line;
    const lastLength = line.notes.slice(lastWord.firstNote).reduce((a, n) => a + n.duration, 0);
    if (isLastLine && after >= TAPE_STOP_GAP_BEATS - EPS && tapeStopWordFits(lastLength, song.bpm)) {
      add(line, lastWord, 'tapeStop', tapeStopStrength(after), `The last word of the section, before ${after} beats without singing.`);
    }
  }
  return out;
}

/** The beats of the song a moment takes: its notes, plus the beat a stutter fills before its word, the swell before a
 *  reverse swell's word, the half beat a tape stop runs past its word, and a delay throw's echoes after its word. */
function extent(c: Candidate, lines: readonly Line[]): [number, number] {
  const line = lineOf(c, lines);
  const from = line.sectionStart + line.notes[c.firstNote]!.start;
  const to = line.sectionStart + end(line.notes[c.lastNote]!);
  if (c.effect === 'stutter') return [from - STUTTER_GAP_BEATS, to];
  if (c.effect === 'reverseSwell') return [from - SWELL_BEATS, to];
  if (c.effect === 'tapeStop') return [from, to + TAPE_STOP_SOURCE_BEATS];
  if (c.effect === 'delayThrow') return [from, to + DELAY_REPEATS * DELAY_BEATS];
  return [from, to];
}

/** Lyric cues first (in the model's order), then melody moments by strength; within each, spread across the sections
 *  (round robin, sections in order of their best moment). */
function rank(cands: readonly Candidate[]): Candidate[] {
  const spread = (tier: Candidate[]) => {
    const queues = new Map<string, Candidate[]>();
    for (const c of tier) (queues.get(c.segment) ?? queues.set(c.segment, []).get(c.segment)!).push(c);
    const out: Candidate[] = [];
    for (let round = 0; out.length < tier.length; round++) for (const q of queues.values()) if (q[round]) out.push(q[round]!);
    return out;
  };
  const lyrics = cands.filter((c) => c.source === 'lyrics');
  const melody = cands.filter((c) => c.source === 'melody').sort((a, b) => b.strength - a.strength);
  return [...spread(lyrics), ...spread(melody)];
}

/**
 * The moments to suggest: every candidate checked against the melody (fitsMelody), then taken in rank order (lyric
 * cues first, then strength, spread across sections), dropping one on a line that already has an effect, one that
 * overlaps another (replace effects of a section also keep MIN_REPLACE_GAP_SEC apart), and all after the 10th. The
 * first 6 are ticked (`on`), skipping one on the line next to a ticked one of its section. `chosen` is in song order;
 * `dropped` names why each was left out.
 */
export function chooseMoments(
  cands: readonly Candidate[],
  lines: readonly Line[],
  bpm: number,
): { chosen: (Candidate & { on: boolean })[]; dropped: { c: Candidate; why: string }[] } {
  if (!(bpm > 0)) throw new Error(`chooseMoments: the tempo must be positive, got ${bpm}`);
  const beatSec = 60 / bpm;
  const dropped: { c: Candidate; why: string }[] = [];
  const fitting: Candidate[] = [];
  for (const c of cands) {
    const why = fitsMelody(c, lines, bpm);
    if (why === null) fitting.push(c);
    else dropped.push({ c, why });
  }
  const kept: Candidate[] = [];
  for (const c of rank(fitting)) {
    if (kept.length >= MAX_SUGGESTIONS) {
      dropped.push({ c, why: `at most ${MAX_SUGGESTIONS} effects are suggested per song` });
      continue;
    }
    if (kept.some((k) => k.segment === c.segment && k.line === c.line)) {
      dropped.push({ c, why: 'another effect on this line ranks higher' });
      continue;
    }
    const [a0, a1] = extent(c, lines);
    // in song time, across section boundaries; replace pairs split the same take only within a section
    const clash = kept.find((k) => {
      const [b0, b1] = extent(k, lines);
      const gapBeats = Math.max(b0 - a1, a0 - b1);
      if (k.segment === c.segment && VOCAL_FX_MODE[c.effect] === 'replace' && VOCAL_FX_MODE[k.effect] === 'replace') return gapBeats * beatSec < MIN_REPLACE_GAP_SEC - EPS;
      return gapBeats < -EPS;
    });
    if (clash) {
      dropped.push({ c, why: `too close to the ${clash.effect} on "${momentWords(clash, lines)}"` });
      continue;
    }
    kept.push(c);
  }
  const on = new Set<Candidate>();
  for (const c of kept) {
    if (on.size >= MAX_ON) break;
    if ([...on].some((t) => t.segment === c.segment && Math.abs(t.line - c.line) === 1)) continue;
    on.add(c);
  }
  const position = (c: Candidate) => lines.findIndex((l) => l.segment === c.segment && l.index === c.line);
  const chosen = kept
    .map((c) => ({ ...c, on: on.has(c) }))
    .sort((a, b) => position(a) - position(b) || a.firstNote - b.firstNote);
  return { chosen, dropped };
}
