// The children's Orchestral track answers the singer (docs/superpowers/specs/2026-12-18-children-genre-design.md,
// "Action gaps", "Sounds and tracks"): the harp, the solo woodwinds or the fiddle play a little line of 2 or 3 chord
// tones in each gap of 2 beats or more between sung lines, and nothing while anyone sings. Action songs leave such a
// gap after every line of the verse tune for the children to clap or stamp; the answer (with the shaker and clap)
// fills it, so it is never silence. A long gap (a section nobody sings in, a long rest) gets an answer in every 4
// beats of it.
//
// The answers are written with the song's vocals, which come first (orchestrate writeVocals), so the clash and
// thin-section steps measure the track as it plays. Only the children's genre has the track as part of its roster
// (selection rollChildrenRoster); any other genre's Orchestral track (a sound the user added) plays the strings bank's
// patterns (orchestral.ts).

import { parseChord, type Rng } from '@casperaki/music-theory';
import { beatsPerBar, chordAtBeat, ChordSymbolSchema, type Segment, type SongStructure, type TimeSignature } from '@casperaki/song-schema';

import type { GeneratorContext } from '../context.js';
import type { VocalResult, VocalSegment } from '../vocals/types.js';
import { addNoteEvent, emptyBarPattern } from './shared.js';
import type { BarPattern, FamilyPattern } from './types.js';

/** The shortest gap between sung notes that gets an answer (beats). */
export const MIN_ANSWER_GAP = 2;
/** The least room an answer needs, from the eighth after the line ends (beats). */
const MIN_ROOM = 1.5;
/** A long gap gets an answer in every stretch of this many beats. */
const ANSWER_EVERY = 4;
/** The answer's register: its first note near a centre drawn in [low, high], every note within [floor, ceiling]. */
const CENTRE = { low: 67, high: 76 };
const FLOOR = 60;
const CEILING = 84;
const EPS = 1e-9;

/** An answer's rhythm: [offset from its start, length] per note (beats), and the room it needs. */
interface Figure {
  readonly notes: readonly (readonly [number, number])[];
  readonly room: number;
}
const FIGURES: readonly Figure[] = [
  { notes: [[0, 0.5], [0.5, 1]], room: 1.5 },
  { notes: [[0, 0.5], [0.5, 0.5], [1, 0.5]], room: 1.5 },
  { notes: [[0, 1], [1, 1]], room: 2 },
  { notes: [[0, 0.5], [0.5, 1.5]], room: 2 },
  { notes: [[0, 0.5], [0.5, 0.5], [1, 1]], room: 2 },
  { notes: [[0, 1], [1, 1], [2, 1]], room: 3 },
  { notes: [[0, 1], [1, 0.5], [1.5, 1.5]], room: 3 },
];

/** A section's sung stretches (every vocal track), in beats from its start, merged where they touch; a note that rings
 *  in from the section before, or a pickup of the next section sung before it starts, is included. */
export function sectionSungSpans(structure: SongStructure, vocals: VocalResult, ts: TimeSignature): Map<string, [number, number][]> {
  const per = beatsPerBar(ts);
  const starts = new Map<string, number>();
  let at = 0;
  for (const s of structure) {
    starts.set(s.name, at);
    at += s.bars.length * per;
  }
  const global: [number, number][] = [];
  const tracks: readonly (readonly VocalSegment[] | undefined)[] = [vocals.segments, vocals.backings, vocals.backings2, vocals.schlagerSupport];
  for (const segments of tracks) {
    for (const seg of segments ?? []) {
      const start = starts.get(seg.segmentName);
      if (start === undefined) throw new Error(`answering lines: the vocals sing in "${seg.segmentName}", which is not a section of the song`);
      seg.bars.forEach((bar, b) => {
        for (const [key, evs] of Object.entries(bar.notes)) {
          for (const e of evs ?? []) {
            const from = start + b * per + Number.parseFloat(key);
            if (e.duration === undefined) throw new Error(`answering lines: a vocal note at beat ${key} of bar ${b + 1} of "${seg.segmentName}" has no duration`);
            global.push([from, from + e.duration]);
          }
        }
      });
    }
  }
  const out = new Map<string, [number, number][]>();
  for (const s of structure) {
    const start = starts.get(s.name)!;
    const end = start + s.bars.length * per;
    out.set(s.name, merged(global.filter(([a, z]) => a < end && z > start).map(([a, z]) => [a - start, z - start])));
  }
  return out;
}

function merged(spans: readonly (readonly [number, number])[]): [number, number][] {
  const sorted = [...spans].sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, z] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + EPS) last[1] = Math.max(last[1], z);
    else out.push([a, z]);
  }
  return out;
}

/** The gaps (beats from the section's start) of 2 beats or more between `sung` stretches in a section `length` beats
 *  long (its start and end count as edges). */
export function answerGaps(sung: readonly (readonly [number, number])[], length: number): [number, number][] {
  const gaps: [number, number][] = [];
  let from = 0;
  for (const [a, z] of merged(sung)) {
    if (a - from >= MIN_ANSWER_GAP - EPS) gaps.push([from, Math.min(a, length)]);
    from = Math.max(from, z);
  }
  if (length - from >= MIN_ANSWER_GAP - EPS) gaps.push([from, length]);
  return gaps;
}

/** The chord sounding at `beat` of the section (one chord per pulse in a structure bar of the metre `ts`). */
function chordAt(ts: TimeSignature, segment: Segment, beat: number): string {
  const per = beatsPerBar(ts);
  const b = Math.floor(beat / per);
  const chords = segment.bars[b]?.chords;
  if (!chords || chords.length === 0) throw new Error(`answering lines: ${segment.name} bar ${b + 1} has no chord`);
  return chordAtBeat(ts, chords, beat - b * per);
}

/** The chord's tones (MIDI) between FLOOR and CEILING. */
function chordPitches(symbol: string): number[] {
  const chord = parseChord(symbol);
  const pcs = new Set(chord.intervals.map((i) => (chord.root + i) % 12));
  const out: number[] = [];
  for (let m = FLOOR; m <= CEILING; m++) if (pcs.has(m % 12)) out.push(m);
  return out;
}

/** One answer from `at` (beats from the section's start), `room` beats long: a figure that fits, its notes walking
 *  the chord tones up or down from a note near a drawn centre. */
function answer(ts: TimeSignature, rng: Rng, segment: Segment, bars: BarPattern[], at: number, room: number): void {
  const fits = FIGURES.filter((f) => f.room <= room + EPS);
  if (fits.length === 0) throw new Error(`answering lines: no answer fits ${room} beats at beat ${at} of ${segment.name}`);
  const figure = rng.pick(fits);
  let up = rng.next() < 0.5;
  const centre = rng.int(CENTRE.low, CENTRE.high);
  let prev: number | undefined;
  for (const [offset, length] of figure.notes) {
    const beat = at + offset;
    const chord = chordAt(ts, segment, beat);
    const pitches = chordPitches(chord);
    let pitch: number;
    if (prev === undefined) {
      pitch = pitches.reduce((best, p) => (Math.abs(p - centre) < Math.abs(best - centre) ? p : best));
    } else {
      const p0 = prev;
      let next = up ? pitches.find((p) => p > p0) : [...pitches].reverse().find((p) => p < p0);
      if (next === undefined) {
        up = !up;
        next = up ? pitches.find((p) => p > p0) : [...pitches].reverse().find((p) => p < p0);
      }
      if (next === undefined) throw new Error(`answering lines: no tone of ${chord} next to MIDI ${p0}`);
      pitch = next;
    }
    prev = pitch;
    const b = Math.floor(beat / beatsPerBar(ts));
    addNoteEvent(bars[b]!, beat - b * beatsPerBar(ts), {
      type: 'noteRelative',
      chord: ChordSymbolSchema.parse(chord),
      distanceFromMiddleC: pitch - 60,
      duration: length,
    });
  }
}

/** The wind-down kind's answers are sparse (design, kinds table: "flute or strings, sparse"): about every other gap
 *  between sung lines (which one first drawn per section), one answer per gap however long, and in a section nobody
 *  sings in one answer every 2 bars at most. */
const WIND_DOWN = 'childrenWindDown';
const SPARSE_UNSUNG_BARS = 2;

/**
 * A children's song's Orchestral part for one section: answers of 2 or 3 chord tones in each gap of 2 beats or more
 * between `sung` stretches (beats from the section's start, every vocal track: sectionSungSpans), one in every 4 beats
 * of a long gap, and nothing under a sung note; sparser in wind-down songs (WIND_DOWN). Throws for any other genre.
 */
export function generateAnsweringLine(ctx: GeneratorContext, segment: Segment, sung: readonly (readonly [number, number])[]): FamilyPattern {
  if (ctx.params.genre !== 'children') {
    throw new Error(`answering lines: only the children's genre's Orchestral track answers the singer (this song is "${ctx.params.genre}")`);
  }
  const rng = ctx.rng.fork('patterns/answering-lines');
  const bars: BarPattern[] = segment.bars.map(() => emptyBarPattern());
  const ts = ctx.timeSignature;
  const length = segment.bars.length * beatsPerBar(ts);
  const sparse = ctx.recipeGenre === WIND_DOWN;
  if (sparse && sung.length === 0) {
    // Nobody sings here (an intro, an outro): one answer every 2 bars.
    for (let at = 0; length - at >= MIN_ROOM - EPS; at += SPARSE_UNSUNG_BARS * beatsPerBar(ts)) answer(ts, rng, segment, bars, at, Math.min(ANSWER_EVERY, length - at));
    return { bars };
  }
  // Sparse: every other gap, starting with the first or the second (drawn).
  let turn = sparse ? rng.int(0, 1) : 0;
  for (const [from, to] of answerGaps(sung, length)) {
    if (sparse && turn++ % 2 === 1) continue;
    // On the eighth after the line ends, then (but in sparse songs) every 4 beats while there is room for one.
    for (let at = Math.ceil(from * 2 - EPS) / 2; to - at >= MIN_ROOM - EPS; at += ANSWER_EVERY) {
      answer(ts, rng, segment, bars, at, Math.min(ANSWER_EVERY, to - at));
      if (sparse) break;
    }
  }
  return { bars };
}
