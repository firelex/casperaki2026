// Same tune, new words (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Form"): a children's song's tune is
// written once and every repeat sings it with new words, one syllable per note. Where a line has a syllable more or less
// than the tune has notes there, a note splits in two or two notes merge, as real nursery songs do: at most
// TUNE_FIT_MAX_CHANGES such changes per line, so the rhythm and contour stay recognisably the same. A line that needs
// more is an error naming it (TuneFitError); the Write lyrics task has the line rewritten once, then fails.

import { FOUR_FOUR, timeSignatureOf, type Song, type TimeSignature } from '@casperaki/song-schema';

import { segmentType } from '../../arrangement-polish/segment-type.js';
import { generatorParams, TrackEditError } from '../../edits/track-edits.js';
import { lyricLines } from '../lyric-lines.js';
import { recutBarsIn } from '../recut.js';
import { pronounceLine, wordsOf } from '../written-lyrics.js';
import type { ChosenMelody } from './choose.js';
import { CHILDREN_TUNES_PARAM, storedChildrenTunes } from './children-tunes.js';
import { childrenMelodyOkIn, isChildren } from './children-rules.js';

/** The most notes of a lyric line that may split or merge to fit its words. */
export const TUNE_FIT_MAX_CHANGES = 2;
/** The shortest half of a split note, in beats (notes start on an eighth and last whole eighths). */
const HALF = 0.5;
const EPS = 1e-6;

export interface TuneNote {
  readonly start: number;
  readonly duration: number;
  readonly midi: number;
}

/** A line of words that cannot be sung to the tune with at most TUNE_FIT_MAX_CHANGES split or merged notes. `line` is
 *  0-based; the message is plain English, for the user and for the lyric writer. */
export class TuneFitError extends TrackEditError {
  constructor(
    readonly part: string,
    readonly line: number,
    readonly syllables: number,
    readonly notes: number,
    message: string,
  ) {
    super(400, 'tune_fit', message);
    this.name = 'TuneFitError';
  }
}

/** How many syllables a line of words is sung in (the pronunciation dictionary's); an unknown word is an error. */
export function lineSyllableCount(text: string): number {
  const words = wordsOf(text);
  const read = pronounceLine(text);
  return words.reduce((a, w, k) => {
    const p = read[k];
    if (!p) throw new Error(`children's words: "${w}" is not in the pronunciation dictionary (line "${text}")`);
    return a + p.phones.length;
  }, 0);
}

const byStart = (a: TuneNote, b: TuneNote) => a.start - b.start;

/** How many notes each lyric line of the tune has, as the words are read onto it (lyric-lines.ts). */
function lineCounts(ts: TimeSignature, notes: readonly TuneNote[], bars: number): number[] {
  return lyricLines(recutBarsIn(ts, { bars, notes: notes.map((n) => ({ start: n.start, duration: n.duration })) }), ts).map((l) => l.length);
}

/** The tune's notes, line by line, in common time (tuneLinesIn). */
export function tuneLines(notes: readonly TuneNote[], bars: number): TuneNote[][] {
  return tuneLinesIn(FOUR_FOUR, notes, bars);
}

/** The tune's notes, line by line (`bars`: the tune's length; one lyric line per lineBeats(ts), pickups with the line
 *  they lead into). */
export function tuneLinesIn(ts: TimeSignature, notes: readonly TuneNote[], bars: number): TuneNote[][] {
  const sorted = [...notes].sort(byStart);
  const counts = lineCounts(ts, sorted, bars);
  let at = 0;
  return counts.map((n) => sorted.slice((at += n) - n, at));
}

/** The tune's syllables per line: its notes per line. */
export const tuneLineSyllables = (notes: readonly TuneNote[], bars: number): number[] => tuneLineSyllablesIn(FOUR_FOUR, notes, bars);
/** The tune's syllables per line in the metre `ts`. */
export const tuneLineSyllablesIn = (ts: TimeSignature, notes: readonly TuneNote[], bars: number): number[] => tuneLinesIn(ts, notes, bars).map((l) => l.length);

/** The line with note `i` split in two: the first half rounded down to an eighth, the second the rest, both on its pitch. */
function split(line: readonly TuneNote[], i: number): TuneNote[] {
  const n = line[i]!;
  const first = Math.max(HALF, Math.floor(n.duration / 2 / HALF) * HALF);
  return [...line.slice(0, i), { start: n.start, duration: first, midi: n.midi }, { start: n.start + first, duration: n.duration - first, midi: n.midi }, ...line.slice(i + 1)];
}

/** The line with notes `i` and `i + 1` sung as one: the first note's pitch, held to the end of the second. */
function merge(line: readonly TuneNote[], i: number): TuneNote[] {
  const a = line[i]!;
  const b = line[i + 1]!;
  return [...line.slice(0, i), { start: a.start, duration: b.start + b.duration - a.start, midi: a.midi }, ...line.slice(i + 2)];
}

/** Every way to give the line `target` notes with |target − notes| splits or merges (splits of notes at least two
 *  eighths long), each way once. */
function variants(line: readonly TuneNote[], target: number): TuneNote[][] {
  if (line.length === target) return [[...line]];
  const step = line.length < target ? (l: readonly TuneNote[]) => l.flatMap((n, i) => (n.duration >= 2 * HALF - EPS ? [split(l, i)] : [])) : (l: readonly TuneNote[]) => l.slice(0, -1).map((_, i) => merge(l, i));
  const seen = new Set<string>();
  const out: TuneNote[][] = [];
  for (const next of step(line)) {
    for (const v of variants(next, target)) {
      const key = JSON.stringify(v);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(v);
    }
  }
  return out;
}

/** A part as people say it: "verse2" → "verse 2", "chorus" → "the chorus". */
const named = (part: string): string => (/\d$/u.test(part) ? part.replace(/(\D)(\d+)$/u, '$1 $2') : `the ${part}`);

/** The share of moves that are steps or repeated notes (children-rules.ts), for choosing among fits. */
function stepShare(notes: readonly TuneNote[]): number {
  const moves = notes.slice(1).map((n, i) => Math.abs(n.midi - notes[i]!.midi));
  return moves.length === 0 ? 1 : moves.filter((d) => d <= 2).length / moves.length;
}

/**
 * The tune sung to `lines` (one per 2 bars of `bars`): a line with as many syllables as the tune has notes there keeps
 * them; one with up to TUNE_FIT_MAX_CHANGES more splits that many notes, one with fewer merges that many pairs. Of the
 * ways that read back as the lines (lyric-lines.ts), the one that keeps most of the tune's steps wins (the first such in
 * order: earlier notes first). More changes, or no way that reads back: TuneFitError naming the part and line.
 */
export function fitWordsToTune(tune: { readonly notes: readonly TuneNote[]; readonly bars: number }, lines: readonly string[], part: string): TuneNote[] {
  return fitWordsToTuneIn(FOUR_FOUR, tune, lines, part);
}

/** fitWordsToTune in the metre `ts` (its lines lineBeats(ts)). */
export function fitWordsToTuneIn(ts: TimeSignature, tune: { readonly notes: readonly TuneNote[]; readonly bars: number }, lines: readonly string[], part: string): TuneNote[] {
  const own = tuneLinesIn(ts, tune.notes, tune.bars);
  if (own.length !== lines.length) throw new Error(`children's words: the ${part} has ${lines.length} lines, but its tune has ${own.length}`);
  const fitted: TuneNote[][] = own.map((l) => [...l]);
  lines.forEach((text, i) => {
    const syllables = lineSyllableCount(text);
    const notes = own[i]!.length;
    const where = `Line ${i + 1} of ${named(part)} ("${text}")`;
    if (Math.abs(syllables - notes) > TUNE_FIT_MAX_CHANGES) {
      throw new TuneFitError(part, i, syllables, notes, `${where} has ${syllables} syllables, but the tune has ${notes} notes there: at most ${TUNE_FIT_MAX_CHANGES} notes may split or merge, so the line needs ${notes - TUNE_FIT_MAX_CHANGES} to ${notes + TUNE_FIT_MAX_CHANGES} syllables.`);
    }
    const counts = (l: readonly TuneNote[]) => lineCounts(ts, [...fitted.slice(0, i), l, ...fitted.slice(i + 1)].flat(), tune.bars);
    const target = fitted.map((l) => l.length);
    target[i] = syllables;
    const ok = variants(own[i]!, syllables).filter((v) => counts(v).join('/') === target.join('/'));
    if (ok.length === 0) {
      throw new TuneFitError(part, i, syllables, notes, `${where} has ${syllables} syllables, but the tune has ${notes} notes there and its notes are too short to split (or merge) into ${syllables} without changing the line: give it ${notes} syllables.`);
    }
    const share = (v: readonly TuneNote[]) => stepShare([...fitted.slice(0, i), v, ...fitted.slice(i + 1)].flat());
    fitted[i] = ok.reduce((best, v) => (share(v) > share(best) + EPS ? v : best));
  });
  const out = fitted.flat();
  const rules = childrenMelodyOkIn(ts, out);
  if (!rules.ok) {
    const changed = fitted.reduce((last, l, i) => (l.length !== own[i]!.length ? i : last), -1);
    if (changed < 0) throw new Error(`children's words: the ${part}'s tune itself breaks the toddler melody rules (${rules.why})`);
    const notes = own[changed]!.length;
    throw new TuneFitError(part, changed, lineSyllableCount(lines[changed]!), notes, `Line ${changed + 1} of ${named(part)} ("${lines[changed]}") changes the tune so that it breaks the toddler melody rules (${rules.why}): give it as many syllables as the tune has notes there (${notes}).`);
  }
  return out;
}

const same = (a: TuneNote, b: TuneNote) => Math.abs(a.start - b.start) < EPS && Math.abs(a.duration - b.duration) < EPS && a.midi === b.midi;

/** How many notes of `from` were split or merged to make `to` (a note split in three counts two). Anything else (a note
 *  moved, lengthened or on another pitch) is an error naming it. */
export function tuneChanges(from: readonly TuneNote[], to: readonly TuneNote[]): number {
  let i = 0;
  let j = 0;
  let changes = 0;
  while (i < from.length && j < to.length) {
    const a = from[i]!;
    const b = to[j]!;
    if (same(a, b)) {
      i++;
      j++;
      continue;
    }
    if (Math.abs(a.start - b.start) > EPS || a.midi !== b.midi) throw new Error(`tune changes: the note at beat ${b.start} (${b.midi}) is neither the tune's note at beat ${a.start} (${a.midi}) nor a split or merge of it`);
    const end = (n: TuneNote) => n.start + n.duration;
    if (b.duration < a.duration - EPS) {
      // a split: notes on the same pitch, end to end, that cover the tune's note exactly
      let k = j;
      while (k + 1 < to.length && end(to[k]!) < end(a) - EPS && Math.abs(to[k + 1]!.start - end(to[k]!)) < EPS && to[k + 1]!.midi === a.midi) k++;
      if (Math.abs(end(to[k]!) - end(a)) > EPS) throw new Error(`tune changes: the notes from beat ${b.start} do not cover the tune's note at beat ${a.start} as a split`);
      changes += k - j;
      i++;
      j = k + 1;
      continue;
    }
    // a merge: the note covers the tune's notes from `a` to one that ends where it ends
    let k = i;
    while (k + 1 < from.length && end(from[k]!) < end(b) - EPS) k++;
    if (k === i || Math.abs(end(from[k]!) - end(b)) > EPS) throw new Error(`tune changes: the note at beat ${b.start} is lengthened, not a merge of the tune's notes`);
    changes += k - i;
    i = k + 1;
    j++;
  }
  if (i < from.length || j < to.length) throw new Error(`tune changes: ${from.length - i} notes of the tune and ${to.length - j} sung notes are left over`);
  return changes;
}

/** A children's song's tunes, by sung section type (as stored: CHILDREN_TUNES_PARAM). A sung type with no stored tune is an
 *  error: its notes have been fitted to words, so they are not the tune. */
export function childrenTunes(song: Song): Record<string, ChosenMelody> {
  const params = generatorParams(song);
  if (!isChildren(params.genre)) throw new Error(`children's words: the song is ${params.genre}, not a children's song`);
  const stored = storedChildrenTunes(params.params);
  const out: Record<string, ChosenMelody> = {};
  for (const s of song.songStructure) {
    const type = segmentType(s.name);
    if (out[type] || !song.arrangement[s.name]?.overrides['Vocal']) continue;
    const tune = stored[type];
    if (!tune) throw new Error(`children's words: the song has no stored tune for its ${type} (params.${CHILDREN_TUNES_PARAM}); choose a new ${type} melody to store one`);
    out[type] = tune;
  }
  return out;
}

/** The syllables per line of each sung type's tune (the lyric writer aims at them). */
export function childrenTuneSyllables(song: Song): Record<string, number[]> {
  const ts = timeSignatureOf(song);
  return Object.fromEntries(Object.entries(childrenTunes(song)).map(([type, melody]) => [type, tuneLineSyllablesIn(ts, melody.notes, melody.bars)]));
}

/** Per line of a tune, the syllable counts it can be sung with: from `min` to `max`, as far either way from its notes
 *  (`target`) as notes can split (long enough ones) or merge and the line still reads back as one, at most
 *  TUNE_FIT_MAX_CHANGES. A line of eighths only cannot take more syllables than notes. */
export interface TuneLineBounds {
  readonly target: number;
  readonly min: number;
  readonly max: number;
}

export function tuneLineBounds(notes: readonly TuneNote[], bars: number): TuneLineBounds[] {
  return tuneLineBoundsIn(FOUR_FOUR, notes, bars);
}

/** tuneLineBounds in the metre `ts`. */
export function tuneLineBoundsIn(ts: TimeSignature, notes: readonly TuneNote[], bars: number): TuneLineBounds[] {
  const own = tuneLinesIn(ts, notes, bars);
  return own.map((line, i) => {
    const target = line.length;
    const takes = (n: number) => {
      if (n < 1) return false;
      const counts = own.map((l) => l.length);
      counts[i] = n;
      return variants(line, n).some((v) => lineCounts(ts, [...own.slice(0, i), v, ...own.slice(i + 1)].flat(), bars).join('/') === counts.join('/'));
    };
    let max = target;
    while (max < target + TUNE_FIT_MAX_CHANGES && takes(max + 1)) max++;
    let min = target;
    while (min > target - TUNE_FIT_MAX_CHANGES && takes(min - 1)) min--;
    return { target, min, max };
  });
}

/** tuneLineBounds of each sung type's tune (childrenTunes). */
export function childrenTuneBounds(song: Song): Record<string, TuneLineBounds[]> {
  const ts = timeSignatureOf(song);
  return Object.fromEntries(Object.entries(childrenTunes(song)).map(([type, melody]) => [type, tuneLineBoundsIn(ts, melody.notes, melody.bars)]));
}
