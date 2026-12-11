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
import { SMALL_WORDS } from './small-words.js';
import { LINE_BARS, SPLIT_REST_BEATS } from './sung-ends.js';
import { normalizeBarBeatKey } from './canonical/normalize.js';
import type { Song } from './schemas/index.js';

// Where a sung line starts and ends, and the notes the singer gets: the one rule the brain (what to sing), the web (the
// As sung view and the line takes) and the Python vocals service (pipeline/soulx.py phrase_groups) all follow. Pure
// and browser-safe (no node: imports).

const BEATS_PER_BAR = 4;

/** A note's start and length in beats from the section start. */
export interface TimedNote {
  readonly start: number;
  readonly duration: number;
}

/** A note as the line rule needs it: its timing, pitch and syllable ("Li-" goes on into the next note, "-" is held). */
export interface LineNote extends TimedNote {
  readonly midi: number;
  readonly word: string;
}

/**
 * The notes (sorted by start) as runs of indexes, each sung as one note: a note going on with the word before it (that
 * word's syllable ends in "-", or the note is held, "-") at the same pitch, straight on (starting no later than the
 * run's end), joins that note's run. An exact port of soulx.py same_note_runs.
 */
export function sameNoteRuns(notes: readonly LineNote[]): number[][] {
  const runs: number[][] = [];
  let openWord = false; // the last sung syllable ("Head-") goes on into the next note
  let runEnd = 0;
  notes.forEach((n, i) => {
    const prev = notes[i - 1];
    if (prev !== undefined && (openWord || n.word === '-') && n.midi === prev.midi && n.start <= runEnd + 1e-9) {
      runs.at(-1)!.push(i);
      runEnd = Math.max(runEnd, n.start + n.duration);
    } else {
      runs.push([i]);
      runEnd = n.start + n.duration;
    }
    if (n.word !== '-') openWord = n.word.endsWith('-');
  });
  return runs;
}

/**
 * The notes (sorted by start) split into the lines the singer sings one at a time, as note indexes: a line per
 * LINE_BARS-bar block of the section, split again at a rest of SPLIT_REST_BEATS or more, a note sung as one with the
 * note before it (sameNoteRuns) never starting one: a run goes by its first note's start and its last end. An exact
 * port of apps/models/services/vocals/pipeline/soulx.py phrase_groups; both run the table of
 * test/fixtures/sung-lines.json.
 */
export function sungLines(notes: readonly LineNote[]): number[][] {
  const runs = sameNoteRuns(notes);
  const heads = runs.map((r) => ({ start: notes[r[0]!]!.start, end: Math.max(...r.map((i) => notes[i]!.start + notes[i]!.duration)) }));
  const groups: number[][] = [];
  heads.forEach((n, k) => {
    const prev = heads[k - 1];
    if (
      prev === undefined ||
      Math.floor(Math.floor(n.start / 4) / LINE_BARS) !== Math.floor(Math.floor(prev.start / 4) / LINE_BARS) ||
      n.start - Math.min(prev.end, n.start) >= SPLIT_REST_BEATS
    ) {
      groups.push([]);
    }
    groups.at(-1)!.push(...runs[k]!);
  });
  return groups;
}

/** A note of the Vocal lane as the singer gets it: beats from the section start, the lane's pitch, its word and phonemes. */
export interface SungNote extends LineNote {
  readonly phonemes: readonly string[];
}

/** A lane's notes that cannot be sung as they are (no word, no phonemes): the message names the lane, bar and beat. */
export class SungNotesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SungNotesError';
  }
}

type LaneEvent = { type?: string; note: number; duration: number; fullWord?: string; vocaloidPhonemes?: string[] };

/** A lane's vocal notes in a section (beats from the section start), in time order. */
function laneEvents(song: Song, segment: string, track: string): { start: number; key: string; barIndex: number; e: LaneEvent }[] {
  const bars = (song.arrangement[segment]?.overrides?.[track]?.bars ?? []) as unknown as readonly { notes?: Record<string, readonly unknown[] | undefined> }[];
  const out: { start: number; key: string; barIndex: number; e: LaneEvent }[] = [];
  bars.forEach((bar, barIndex) => {
    for (const [key, evs] of Object.entries(bar.notes ?? {})) {
      for (const e of (evs ?? []) as LaneEvent[]) {
        if (e.type === 'vocalNote') out.push({ start: barIndex * BEATS_PER_BAR + Number.parseFloat(key), key, barIndex, e });
      }
    }
  });
  return out.sort((a, b) => a.start - b.start);
}

/** A lane's vocal notes in a section, pitch and timing only (backing lanes carry the lead's words, not their own; a
 *  melody before its lyrics are written has none). */
export function laneTimedNotes(song: Song, segment: string, track: string): (TimedNote & { midi: number })[] {
  return laneEvents(song, segment, track).map(({ start, e }) => ({ start, duration: e.duration, midi: e.note }));
}

/** A lane's vocal notes in a section with their words and phonemes; a note without either is a SungNotesError
 *  ("write lyrics first"). */
export function laneSungNotes(song: Song, segment: string, track: string): SungNote[] {
  return laneEvents(song, segment, track).map(({ start, key, barIndex, e }) => {
    const where = `${track} in ${segment} bar ${barIndex + 1} beat ${key}`;
    if (!e.fullWord) throw new SungNotesError(`${where}: a note without a word: write lyrics first`);
    if (!e.vocaloidPhonemes || e.vocaloidPhonemes.length === 0) throw new SungNotesError(`${where}: a note without phonemes: write lyrics first`);
    return { start, duration: e.duration, midi: e.note, word: e.fullWord, phonemes: [...e.vocaloidPhonemes] };
  });
}

/** The lane the lead is sung from. */
export const LEAD_LANE = 'Vocal';

/** A section's lead notes as the singer gets them: the singer's phrasing (owner 2026-12-06) in songs made with the
 *  rule, the stressed syllable getting the length; `phrased` false (the notes as written) in songs made before. The
 *  lane, the piano roll, keeps the melody as written. */
export function leadSungNotes(song: Song, segment: string): { phrased: boolean; notes: SungNote[] } {
  const written = laneSungNotes(song, segment, LEAD_LANE);
  const params = (song.generator?.params as { params?: Record<string, unknown> } | undefined)?.params;
  const phrased = params?.[STRESS_LENGTHS_PARAM] === true;
  return { phrased, notes: phrased ? stressGetsTheLength(written) : written };
}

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

const beatKey = (start: number) => {
  const inBar = start - Math.floor(start / BEATS_PER_BAR + EPS) * BEATS_PER_BAR;
  return normalizeBarBeatKey(String(Math.round(inBar * 1e6) / 1e6));
};
