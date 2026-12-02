// A recipe's club lines (EDM, owner 2026-12-02, after "I Don't Wanna Wait"; docs/71-edm-club.md): the bass of the
// listed section types plays a club bass line and the lead and plucked synths play chord stabs, one rhythm drawn per
// song and section type, written over the section's chords. They replace those lanes' generated patterns.

import { parseChord, type Rng } from '@casperaki/music-theory';
import { MidiNoteSchema, type ClubBassLine, type Segment, type SongStructure, type StabRhythm } from '@casperaki/song-schema';

import type { GeneratorContext } from '../context.js';
import type { SelectionResult } from '../selection/types.js';
import { addNoteEvent, emptyBarPattern } from '../patterns/shared.js';
import type { BarPattern, PatternResult } from '../patterns/types.js';
import { segmentType } from './segment-type.js';

/** The bass sits in E1..D#2 (the measured line's median is A1). */
const BASS_LOW = 28;
/** Stab chords sit in C4..B4, close voiced, so they lead smoothly from chord to chord. */
const STAB_LOW = 60;

const mod12 = (n: number) => ((n % 12) + 12) % 12;

function chordAt(segment: Segment, bar: number, beat: number): ReturnType<typeof parseChord> {
  const chords = segment.bars[bar]!.chords;
  const symbol = chords[Math.min(chords.length - 1, Math.floor(beat))];
  if (!symbol) throw new Error(`club lines: segment "${segment.name}" bar ${bar} has no chord`);
  return parseChord(symbol);
}

/** Note starts (beats in a bar) and lengths of a bass line. */
const BASS_HITS: Readonly<Record<ClubBassLine, readonly (readonly [number, number])[]>> = {
  offbeat: [0.5, 1.5, 2.5, 3.5].map((b) => [b, 0.5] as const),
  rolling: [0, 1, 2, 3].flatMap((b) => [[b + 0.25, 0.25], [b + 0.5, 0.25], [b + 0.75, 0.25]] as const),
  octaves: [0.5, 1.5, 2.5, 3.5].map((b) => [b, 0.5] as const),
  held: [[0, 4]],
};

function bassBars(segment: Segment, line: ClubBassLine): BarPattern[] {
  return segment.bars.map((_, bar) => {
    const out = emptyBarPattern();
    BASS_HITS[line].forEach(([beat, duration], i) => {
      // The lowest note of the chord's root at or above BASS_LOW.
      const root = BASS_LOW + mod12(chordAt(segment, bar, beat).root - BASS_LOW);
      const note = line === 'octaves' && i % 2 === 1 ? root + 12 : root;
      addNoteEvent(out, beat, { type: 'note', note: MidiNoteSchema.parse(note), duration });
    });
    return out;
  });
}

/** Stab starts (beats in a bar) by rhythm; every stab a 16th long. */
const STAB_STARTS: Readonly<Record<StabRhythm, readonly number[]>> = {
  offbeat: [0.5, 1.5, 2.5, 3.5],
  eighths: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
  eAnd: [0, 1, 2, 3].flatMap((b) => [b + 0.25, b + 0.5]),
  threeThreeTwo: [0, 0.75, 1.5, 2, 2.75, 3.5],
};
const STAB_LENGTH = 0.25;

function stabBars(segment: Segment, rhythm: StabRhythm): BarPattern[] {
  return segment.bars.map((_, bar) => {
    const out = emptyBarPattern();
    for (const beat of STAB_STARTS[rhythm]) {
      const chord = chordAt(segment, bar, beat);
      const pcs = [...new Set(chord.intervals.map((iv) => mod12(chord.root + iv)))];
      for (const pc of pcs) addNoteEvent(out, beat, { type: 'note', note: MidiNoteSchema.parse(STAB_LOW + pc), duration: STAB_LENGTH });
    }
    return out;
  });
}

/** One choice per song and section type, from its own stream. */
function choose<T>(rng: Rng, kind: string, type: string, options: readonly T[] | undefined): T | undefined {
  if (!options) return undefined;
  if (options.length === 0) throw new Error(`club lines: the recipe lists no ${kind} for "${type}"`);
  return rng.fork(`${kind}/${type}`).pick(options);
}

/** The patterns with the recipe's club bass lines and stabs. Unchanged without a recipe that asks for them. */
export function applyClubLines(ctx: GeneratorContext, structure: SongStructure, selection: SelectionResult, patterns: PatternResult): PatternResult {
  const bassLines = ctx.recipe?.bassLines;
  const stabs = ctx.recipe?.stabs;
  if (!bassLines && !stabs) return patterns;
  const rng = ctx.rng.fork('recipe/club-lines');
  const familyOf = new Map(selection.instruments.map((s) => [s.lane, s.family]));
  const byName = new Map(structure.map((s) => [s.name, s]));
  const lineOf = new Map<string, ClubBassLine | undefined>();
  const stabOf = new Map<string, StabRhythm | undefined>();
  return {
    segments: patterns.segments.map((seg) => {
      const segment = byName.get(seg.segmentName);
      if (!segment) throw new Error(`club lines: no section "${seg.segmentName}" in the structure`);
      const type = segmentType(seg.segmentName);
      if (!lineOf.has(type)) lineOf.set(type, choose(rng, 'bass', type, bassLines?.[type as keyof typeof bassLines]));
      if (!stabOf.has(type)) stabOf.set(type, choose(rng, 'stabs', type, stabs?.[type as keyof typeof stabs]));
      const line = lineOf.get(type);
      const stab = stabOf.get(type);
      const lanes = Object.fromEntries(
        Object.entries(seg.lanes).map(([lane, p]) => {
          const family = familyOf.get(lane);
          if (line && family === 'bass') return [lane, { bars: bassBars(segment, line) }];
          if (stab && (family === 'synths' || family === 'pluckedSynths')) return [lane, { bars: stabBars(segment, stab) }];
          return [lane, p];
        }),
      );
      return { ...seg, lanes };
    }),
  };
}

