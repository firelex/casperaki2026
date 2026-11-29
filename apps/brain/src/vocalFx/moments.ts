// Add vocal FX: choosing the moments on the sung lead melody (docs/superpowers/specs/2026-11-29-vocal-fx-design.md §4).
// Pure: the sung lines of a song, the moments the melody itself suggests, the check of any moment (a language model's
// cue too) against the melody, and the choice of at most 10 moments with the best 6 ticked.
//
// Beats are counted from the section start, as SungNote does. Note indices (firstNote, lastNote) are indices into the
// line's notes. A word effect covers all the notes of one word; a line effect (telephone, underwater, hard tune) covers
// the whole line. The vocals service (apps/models/services/vocals/pipeline/fx.py) fails the whole task on a moment it cannot
// render. Checked here first, allowing for the service moving a word's start by its onset search: a replace effect's
// span (with its crossfade handle) must start inside the take; a stutter's extra beat too; a tape stop's word must
// still hold the half beat it slows; two replace spans of a section must leave room for both crossfades. Other
// refusals of the service (a silent span, notes that do not match the take) depend on the audio and are not checked.
//
// Every end and gap is measured from where the voice really stops (Line.sungEnds, sung.ts): SoulX sings a phrase's
// last note up to a beat past its written end.

import { generatorParams, segmentType, sungMelodyOf, type SungNote } from '@casperaki/arrangement';
import { FX_XFADE_SEC, VOCAL_FX_MODE, type Song, type VocalFxEffect } from '@casperaki/song-schema';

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
};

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
/** Hard tune ranks by the line's pitch changes: 4 changes weigh as a swell. */
const tuneStrength = (changes: number) => changes / 2;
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

/** The words the list shows: the word, or the whole line for a line effect. */
export function momentWords(c: Candidate, lines: readonly Line[]): string {
  const line = lineOf(c, lines);
  if (LINE_EFFECTS.includes(c.effect)) return line.text;
  return lineWords(line)
    .filter((w) => w.firstNote >= c.firstNote && w.lastNote <= c.lastNote)
    .map((w) => w.text)
    .join(' ');
}

/** The notes of a section over all its lines: start and sung end. */
const sectionNotes = (segment: string, lines: readonly Line[]) =>
  lines.filter((l) => l.segment === segment).flatMap((l) => l.notes.map((n, i) => ({ start: n.start, sungEnd: sungEnd(l, i) })));

/** Beats of silence after the voice stops singing the line's note i, to the next note of the section or to the section
 *  end. */
function gapAfter(line: Line, lines: readonly Line[], i: number): number {
  const at = sungEnd(line, i);
  const next = sectionNotes(line.segment, lines).find((n) => n.start > line.notes[i]!.start + EPS);
  return (next ? next.start : line.sectionBeats) - at;
}

/** Beats of silence before the beat `at`, back to where the voice stops singing the previous note of the section;
 *  undefined when none comes before. */
function gapBefore(line: Line, lines: readonly Line[], at: number): number | undefined {
  const prev = sectionNotes(line.segment, lines).filter((n) => n.start < at - EPS).at(-1);
  return prev ? at - prev.sungEnd : undefined;
}

/** A word's sung length in beats: from its first note's start to where the voice stops its last note. */
const sungLength = (line: Line, c: Pick<Candidate, 'firstNote' | 'lastNote'>) => sungEnd(line, c.lastNote) - line.notes[c.firstNote]!.start;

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
  const beatSec = 60 / bpm;
  // the service may start the span ONSET_SLACK_SEC early, and its crossfade handle before that must lie in the take
  // (a stutter is measured from its extra beat, below)
  if (VOCAL_FX_MODE[c.effect] === 'replace' && c.effect !== 'stutter' && first.start * beatSec < ONSET_SLACK_SEC + FX_XFADE_SEC - EPS) {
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
  switch (c.effect) {
    case 'stutter': {
      const syllables = c.lastNote - c.firstNote + 1;
      if (syllables > 2) return `a stutter needs a word of 1 or 2 syllables, and this one has ${syllables}`;
      if (Math.abs(first.start * 2 - Math.round(first.start * 2)) > EPS) return `a stutter needs a word starting on a beat or half beat, and this one starts at beat ${first.start}`;
      // the beat it fills must be free of the previous word's voice, even when the service starts it ONSET_SLACK_SEC early
      const before = gapBefore(line, lines, first.start);
      if (before !== undefined && before * beatSec < STUTTER_GAP_BEATS * beatSec + ONSET_SLACK_SEC - EPS) {
        return `a stutter needs a beat plus ${ONSET_SLACK_SEC.toFixed(2)} s without singing before the word, and this one has ${before} beats after the voice stops`;
      }
      if ((first.start - STUTTER_GAP_BEATS) * beatSec < ONSET_SLACK_SEC + FX_XFADE_SEC - EPS) {
        return `a stutter fills the beat before the word, and the word at beat ${first.start} leaves no full beat after the section start`;
      }
      return null;
    }
    case 'delayThrow': {
      const after = gapAfter(line, lines, c.lastNote);
      return after >= THROW_GAP_BEATS - EPS ? null : `a delay throw needs a gap of at least 1 beat after the word, and this one has ${after} beats after the voice stops`;
    }
    case 'tapeStop': {
      const isLast = lines.filter((l) => l.segment === c.segment).at(-1) === line && wi === words.length - 1;
      if (!isLast) return 'a tape stop goes on the last word of the section';
      const after = line.sectionBeats - sungEnd(line, c.lastNote);
      if (after < TAPE_STOP_GAP_BEATS - EPS) return `a tape stop needs ${TAPE_STOP_GAP_BEATS} beats without singing to the section end, and this word leaves ${after} after the voice stops`;
      const length = sungLength(line, c);
      if (!tapeStopWordFits(length, bpm)) return `a tape stop needs a word of at least half a beat plus ${ONSET_LATE_SEC.toFixed(2)} s, and this one is sung for ${length} beats`;
      return null;
    }
    case 'reverseSwell':
      return wi === 0 ? null : 'a reverse swell rises into the first word of a line';
    default:
      throw new Error(`fitsMelody: no rule for the effect "${c.effect}"`);
  }
}

/** The moments the melody suggests (spec §4): lines whose pitch changes most (hard tune), line ends before a gap (delay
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
    const all: Word = { text: line.text, firstNote: 0, lastNote: line.notes.length - 1 };
    const changes = pitchChanges(line, 0, line.notes.length - 1);
    if (changes >= MIN_PITCH_CHANGES) add(line, all, 'hardTune', tuneStrength(changes), `The melody changes note ${changes} times in this line.`);

    const lastWord = words.at(-1)!;
    const after = gapAfter(line, lines, line.notes.length - 1);
    if (after >= THROW_GAP_BEATS - EPS) add(line, lastWord, 'delayThrow', throwStrength(after), `The line ends with ${after} beats of space after it.`);

    const sectionIndex = order.indexOf(line.segment);
    if (line.index === 0 && segmentType(line.segment) === 'chorus' && sectionIndex > 0) {
      add(line, words[0]!, 'reverseSwell', SWELL_STRENGTH, 'The first word of a chorus.');
    }

    const isLastLine = lines.filter((l) => l.segment === line.segment).at(-1) === line;
    if (isLastLine && after >= TAPE_STOP_GAP_BEATS - EPS && tapeStopWordFits(sungLength(line, lastWord), song.bpm)) {
      add(line, lastWord, 'tapeStop', tapeStopStrength(after), `The last word of the section, before ${after} beats without singing.`);
    }
  }
  return out;
}

/** The beats of the song a moment takes: its notes as sung, plus the beat a stutter fills before its word, the swell
 *  before a reverse swell's word, the half beat (at least RELEASE_SEC) a tape stop runs past its word, and a delay
 *  throw's echoes after its word. */
function extent(c: Candidate, lines: readonly Line[], bpm: number): [number, number] {
  const line = lineOf(c, lines);
  const from = line.sectionStart + line.notes[c.firstNote]!.start;
  const to = line.sectionStart + sungEnd(line, c.lastNote);
  if (c.effect === 'stutter') return [from - STUTTER_GAP_BEATS, to];
  if (c.effect === 'reverseSwell') return [from - SWELL_BEATS, to];
  if (c.effect === 'tapeStop') return [from, to + Math.max(TAPE_STOP_SOURCE_BEATS, (RELEASE_SEC * bpm) / 60)];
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
 * cues first, then strength, spread across sections), dropping one on a line that already has an effect, one past
 * MAX_PER_EFFECT of its effect, one that overlaps another (replace effects of a section also keep MIN_REPLACE_GAP_SEC
 * apart), and all after the 10th. The
 * first 6 are ticked (`on`, tickMoments). `chosen` is in song order, each with its `rank` (0 first) and its line's
 * `position` (tickMoments); `dropped` names why each was left out.
 */
export function chooseMoments(
  cands: readonly Candidate[],
  lines: readonly Line[],
  bpm: number,
): { chosen: (Candidate & { on: boolean; rank: number; position: number })[]; dropped: { c: Candidate; why: string }[] } {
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
    if (kept.filter((k) => k.effect === c.effect).length >= MAX_PER_EFFECT) {
      dropped.push({ c, why: `at most ${MAX_PER_EFFECT} ${c.effect} effects are suggested per song` });
      continue;
    }
    const [a0, a1] = extent(c, lines, bpm);
    // in song time, across section boundaries; replace pairs split the same take only within a section
    const clash = kept.find((k) => {
      const [b0, b1] = extent(k, lines, bpm);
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
  const position = (c: Candidate) => lines.findIndex((l) => l.segment === c.segment && l.index === c.line);
  const on = tickMoments(kept, position);
  const chosen = kept
    .map((c, rank) => ({ ...c, on: on.has(c), rank, position: position(c) }))
    .sort((a, b) => a.position - b.position || a.firstNote - b.firstNote);
  return { chosen, dropped };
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
