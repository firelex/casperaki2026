// The stressed syllable gets the length: the singer's phrasing (owner 2026-12-06, "Nobody knows": "The speakers hum"
// sounded rushed: "and" was held a beat, the stressed "Spea-" got an eighth; "Ideal" once the two lengths were swapped).
// A small word (SMALL_WORDS: and, the, is …) held longer than the stressed syllable straight after it gives that
// syllable its length: the longest small word of the pickup (the small words sung without a rest before the stressed
// syllable, never a line's last note) takes the stressed syllable's length, the stressed syllable takes the small
// word's, the notes between move up. Pitches stay with their syllables, the stressed syllable's end stays, so nothing
// after it moves. Only the notes sent to the singer change (apps/brain sing/plan.ts); the piano roll keeps the melody
// as written (owner: "the original melody should stay in the piano roll", with a view of what the singer gets). A song
// made with the rule records it (STRESS_LENGTHS_PARAM): songs made before are sung as written.

import { lyricLines } from './lyric-lines.js';
import { SMALL_WORDS } from './recut.js';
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
