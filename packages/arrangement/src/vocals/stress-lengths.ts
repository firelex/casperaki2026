// The stressed syllable gets the length (owner 2026-12-06, "Nobody knows": "The speakers hum" sounded rushed: "and" was
// held a beat, the stressed "Spea-" got an eighth; "Ideal" once the two lengths were swapped). After the melody is
// chosen and its words attached, a small word (SMALL_WORDS: and, the, is …) held longer than the stressed syllable
// straight after it gives that syllable its length: the longest small word of the pickup (the small words sung
// without a rest before the stressed syllable) takes the stressed syllable's length, the stressed syllable takes the
// small word's, the notes between move up. Pitches stay with their syllables, the stressed syllable's end stays, so
// nothing after it moves. A song made with the rule records it (STRESS_LENGTHS_PARAM): songs made before keep their
// rhythm when edited.

import { lyricLines } from './lyric-lines.js';
import { SMALL_WORDS } from './recut.js';
import type { VocalBar, VocalNoteEvent, VocalSegment } from './types.js';
import { beatKey } from './written-lyrics.js';

/** The song's mark for the rule. */
export const STRESS_LENGTHS_PARAM = 'stressLengths';

export interface WordNote {
  readonly start: number;
  readonly duration: number;
  /** The syllable as sung: a syllable with more of its word after it ends in "-" ("Spea-"). */
  readonly word?: string;
  readonly phonemes?: readonly string[];
}

const EPS = 1e-6;
const BEATS_PER_BAR = 4;
const bare = (w: string) => w.toLowerCase().replace(/[^a-z']/g, '');
/** The note before is a syllable with more of its word after it: this one is not a word on its own. */
const continues = (before: WordNote | undefined) => before?.word?.endsWith('-') === true;
const smallWord = (n: WordNote, before: WordNote | undefined) =>
  n.word !== undefined && !n.word.endsWith('-') && !continues(before) && SMALL_WORDS.has(bare(n.word));
/** A syllable with the dictionary's main stress that is not a small word. */
const stressed = (n: WordNote, before: WordNote | undefined) =>
  n.phonemes !== undefined && n.phonemes.some((p) => p.endsWith('1')) && !smallWord(n, before);

/** The notes (in time order) with the rule applied; the others are returned as they are. */
export function stressGetsTheLength<T extends WordNote>(notes: readonly T[]): T[] {
  const out = [...notes];
  const lineEnds = lineEndsOf(notes);
  for (let j = 1; j < out.length; j++) {
    if (!stressed(out[j]!, out[j - 1])) continue;
    // The pickup: small words straight before it, without a rest, in its line (a line's last note is held there:
    // "Stepping out | Hold me now").
    let k = j;
    while (k > 0 && !lineEnds.has(k - 1) && smallWord(out[k - 1]!, out[k - 2]) && Math.abs(out[k - 1]!.start + out[k - 1]!.duration - out[k]!.start) < EPS) k--;
    if (k === j) continue;
    let m = k;
    for (let i = k + 1; i < j; i++) if (out[i]!.duration > out[m]!.duration + EPS) m = i;
    const long = out[m]!.duration;
    const short = out[j]!.duration;
    if (long <= short + EPS) continue;
    const shift = long - short;
    out[m] = { ...out[m]!, duration: short };
    for (let i = m + 1; i < j; i++) out[i] = { ...out[i]!, start: out[i]!.start - shift };
    out[j] = { ...out[j]!, start: out[j]!.start - shift, duration: long };
  }
  return out;
}

/** The indices of the lines' last notes, the lines as lyric-lines.ts reads them. */
function lineEndsOf(notes: readonly WordNote[]): Set<number> {
  if (notes.length === 0) return new Set();
  const bars = Array.from({ length: Math.floor(notes.at(-1)!.start / BEATS_PER_BAR + EPS) + 1 }, () => ({ notes: {} as Record<string, unknown[]> }));
  for (const n of notes) {
    const b = Math.floor(n.start / BEATS_PER_BAR + EPS);
    (bars[b]!.notes[beatKey(n.start)] ??= []).push({ type: 'vocalNote', duration: n.duration });
  }
  const index = new Map(notes.map((n, i) => [Math.round(n.start * 1e6), i]));
  return new Set(lyricLines(bars).map((line) => index.get(Math.round(line.at(-1)!.start * 1e6))!));
}

/** The rule on a lead section's notes (one note per beat key, words attached). */
export function stressLengthsOnSegment(segment: VocalSegment): VocalSegment {
  const notes = segment.bars.flatMap((bar, b) =>
    (Object.entries(bar.notes) as [string, VocalNoteEvent[] | undefined][]).map(([beat, evs]) => {
      if (evs?.length !== 1) throw new Error(`stress lengths: ${segment.segmentName} bar ${b + 1} beat ${beat} has ${evs?.length ?? 0} lead notes`);
      const ev = evs[0]!;
      if (ev.duration === undefined) throw new Error(`stress lengths: ${segment.segmentName} bar ${b + 1} beat ${beat} has no length`);
      return { start: b * BEATS_PER_BAR + Number(beat), duration: ev.duration, ev, ...(ev.fullWord !== undefined && { word: ev.fullWord }), ...(ev.vocaloidPhonemes && { phonemes: ev.vocaloidPhonemes }) };
    }),
  ).sort((a, b) => a.start - b.start);
  const moved = stressGetsTheLength(notes);
  if (moved.every((n, i) => n === notes[i])) return segment;
  const bars: VocalBar[] = segment.bars.map((bar) => ({ ...bar, notes: {} }));
  for (const n of moved) {
    const b = Math.floor(n.start / BEATS_PER_BAR + EPS);
    const bar = bars[b];
    if (!bar) throw new Error(`stress lengths: ${segment.segmentName} a note moved to beat ${n.start}, outside the section`);
    (bar.notes as Record<string, VocalNoteEvent[]>)[beatKey(n.start - b * BEATS_PER_BAR)] = [{ ...n.ev, duration: n.duration }];
  }
  return { ...segment, bars };
}
