// Casperaki Techno's sequence (owner 2026-12-02: "Take out the tonal parts then and build a pattern generator, which
// probably is going to be more flexible"; docs/74). The pack's chord and synth loops locked a song to one chord; the
// tonal parts are now written: the fitted bass and the chord stabs (club-lines.ts), and here the sequence, techno's
// repeating synth figure, played with the packs' own synths.
//
// One figure per song, drawn from five shapes (each step a 16th; a figure is one or two bars):
//   rolling   16ths on the chord's root with octave jumps and a few rests (the hypnotic driver)
//   offbeat   the root and fifth on every off-beat 8th
//   arp       the chord tones climbing (or climbing and falling) over two octaves
//   pedal     16ths on the root, every fourth step a chord tone above
//   motif     a two-bar phrase of eight chord tones, answered by the root at its end
// The figure is written in chord-relative steps, so it follows every chord of the section. Sections vary it: the
// groove plays a thinned figure (every other note), the build the full one with a roll into the last bar, the drop
// the full figure, the breakdown one long chord tone a beat; intro and outro have no sequence (techno-parts.ts).

import { parseChord, type Rng } from '@casperaki/music-theory';
import { beatsPerBar, chordAtBeat, MidiNoteSchema, type Segment, type SongStructure, type TimeSignature } from '@casperaki/song-schema';

import type { GeneratorContext } from '../context.js';
import type { SelectionResult } from '../selection/types.js';
import { addNoteEvent, emptyBarPattern } from '../patterns/shared.js';
import type { BarPattern, PatternResult } from '../patterns/types.js';
import { segmentType } from './segment-type.js';

export type SequenceShape = 'rolling' | 'offbeat' | 'arp' | 'pedal' | 'motif';
export const SEQUENCE_SHAPES: readonly SequenceShape[] = ['rolling', 'offbeat', 'arp', 'pedal', 'motif'];

/** A figure's step: a 16th position in the figure, a chord-relative pitch (semitones over the chord's root; `tone`
 *  indexes the chord's tones instead when set), and a length in 16ths. */
interface Step {
  readonly at: number;
  readonly semis?: number;
  readonly tone?: number;
  readonly len: number;
}

/** The sequence's register: chord roots folded into C3..B3 (MIDI 48..59), figures climb from there. */
const LOW = 48;
/** A figure's steps are 16ths: four a beat, sixteen in each of its bars (written as four-four bars). */
const STEPS_PER_BEAT = 4;
const FIGURE_BAR_STEPS = 16;
const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** The song's figure: its steps over `bars` bars (1 or 2). */
export function drawFigure(rng: Rng, shape: SequenceShape): { readonly bars: number; readonly steps: readonly Step[] } {
  switch (shape) {
    case 'rolling': {
      const rests = new Set<number>();
      while (rests.size < 3) rests.add(1 + Math.floor(rng.next() * 15));
      const steps: Step[] = [];
      for (let i = 0; i < 16; i++) if (!rests.has(i)) steps.push({ at: i, semis: rng.next() < 0.25 ? 12 : 0, len: 1 });
      return { bars: 1, steps };
    }
    case 'offbeat':
      return { bars: 1, steps: [2, 6, 10, 14].map((at, i) => ({ at, semis: i % 2 === 0 ? 0 : 7, len: 1 })) };
    case 'arp': {
      const upDown = rng.next() < 0.5;
      const climb = [0, 1, 2, 3, 4, 5, 6, 7];
      const order = upDown ? [...climb, ...climb.slice(1, -1).reverse()] : [...climb, ...climb];
      return { bars: 1, steps: order.slice(0, 16).map((tone, at) => ({ at, tone, len: 1 })) };
    }
    case 'pedal':
      return { bars: 1, steps: Array.from({ length: 16 }, (_, at) => (at % STEPS_PER_BEAT === 3 ? { at, tone: 1 + Math.floor(rng.next() * 3), len: 1 } : { at, semis: 0, len: 1 })) };
    case 'motif': {
      const at = [0, 3, 6, 8, 11, 14, 16, 19];
      const steps = at.map((a) => ({ at: a, tone: Math.floor(rng.next() * 6), len: 2 }));
      // the answer: the phrase's second bar ends on the root
      return { bars: 2, steps: [...steps, { at: 22, semis: 0, len: 4 }, { at: 28, semis: 12, len: 2 }] };
    }
  }
}

/** The pitch of a step over a chord: the chord's root folded into the register, plus the step's interval. */
function pitchOf(step: Step, symbol: string): number {
  const chord = parseChord(symbol);
  const root = LOW + mod12(chord.root - LOW);
  if (step.tone === undefined) return root + step.semis!;
  const tones = [...new Set(chord.intervals.map((iv) => mod12(iv)))].sort((a, b) => a - b);
  const octave = Math.floor(step.tone / tones.length);
  return root + tones[step.tone % tones.length]! + 12 * octave;
}

function chordAt(ts: TimeSignature, segment: Segment, bar: number, beat: number): string {
  const chords = segment.bars[bar]?.chords;
  const symbol = chords && chords.length > 0 ? chordAtBeat(ts, chords, beat) : undefined;
  if (!symbol) throw new Error(`techno lines: segment "${segment.name}" bar ${bar} has no chord`);
  return symbol;
}

function note(out: BarPattern, beat: number, midi: number, beats: number): void {
  addNoteEvent(out, beat, { type: 'note', note: MidiNoteSchema.parse(midi), duration: beats });
}

/** A section's sequence bars (of the metre `ts`) from the song's figure, varied by the section type. In three-four and six-eight each
 *  of the figure's bars plays its first three beats. */
export function sequenceBars(ts: TimeSignature, segment: Segment, type: string, figure: { readonly bars: number; readonly steps: readonly Step[] }): BarPattern[] {
  const barBeats = beatsPerBar(ts);
  const barSteps = barBeats * STEPS_PER_BEAT;
  return segment.bars.map((_, b) => {
    const out = emptyBarPattern();
    if (type === 'break') {
      // the breakdown: one long chord tone a beat, climbing through the chord
      for (let beat = 0; beat < barBeats; beat++) note(out, beat, pitchOf({ at: 0, tone: beat % 3, len: STEPS_PER_BEAT }, chordAt(ts, segment, b, beat)), 1);
      return out;
    }
    const inFigure = (b % figure.bars) * FIGURE_BAR_STEPS;
    const steps = figure.steps.filter((s) => s.at >= inFigure && s.at < inFigure + barSteps);
    const thinned = type === 'verse';
    steps.forEach((s, i) => {
      if (thinned && i % 2 === 1) return;
      const beat = (s.at - inFigure) / STEPS_PER_BEAT;
      note(out, beat, pitchOf(s, chordAt(ts, segment, b, beat)), Math.min(s.len / STEPS_PER_BEAT, barBeats - beat) * 0.9);
    });
    // the build's last bar rolls into the drop: 16ths on the root over its last beat
    if (type === 'preChorus' && b === segment.bars.length - 1) {
      for (let i = barSteps - STEPS_PER_BEAT; i < barSteps; i++) note(out, i / STEPS_PER_BEAT, pitchOf({ at: i, semis: 12, len: 1 }, chordAt(ts, segment, b, i / STEPS_PER_BEAT)), 0.2);
    }
    return out;
  });
}

/** The bass in a recipe's register (`bassRegister`): every note moved by its transpose, then folded under its ceiling. */
export function applyBassRegister(ctx: GeneratorContext, selection: SelectionResult, patterns: PatternResult): PatternResult {
  const register = ctx.recipe?.bassRegister;
  if (register === undefined) return patterns;
  const bass = new Set(selection.instruments.filter((s) => s.family === 'bass').map((s) => s.lane));
  const fold = (n: number) => {
    let m = n + register.transpose;
    while (m > register.ceiling) m -= 12;
    return m;
  };
  return {
    segments: patterns.segments.map((seg) => ({
      ...seg,
      lanes: Object.fromEntries(
        Object.entries(seg.lanes).map(([lane, p]) => [
          lane,
          !bass.has(lane)
            ? p
            : { ...p, bars: p.bars.map((bar) => ({ ...bar, notes: Object.fromEntries(Object.entries(bar.notes).map(([k, es]) => [k, (es ?? []).map((e) => (e.type === 'note' && typeof e.note === 'number' ? { ...e, note: MidiNoteSchema.parse(fold(e.note)) } : e))])) })) },
        ]),
      ),
    })),
  };
}

/** The patterns with the techno sequence written on its track (a recipe with `sequence`: the song's synths-class track,
 *  techno's roster has no other). Unchanged without it. */
export function applyTechnoLines(ctx: GeneratorContext, structure: SongStructure, selection: SelectionResult, patterns: PatternResult): PatternResult {
  if (!ctx.recipe?.sequence) return patterns;
  const lanes = selection.instruments.filter((s) => s.family === 'synths');
  if (lanes.length !== 1) throw new Error(`techno lines: the sequence needs exactly one synths track, the song has ${lanes.length}`);
  const lane = lanes[0]!.lane;
  const rng = ctx.rng.fork('recipe/techno-lines');
  const shape = rng.pick(SEQUENCE_SHAPES);
  const figure = drawFigure(rng.fork(shape), shape);
  const byName = new Map(structure.map((s) => [s.name, s]));
  return {
    segments: patterns.segments.map((seg) => {
      if (!seg.lanes[lane]) return seg;
      const segment = byName.get(seg.segmentName);
      if (!segment) throw new Error(`techno lines: no section "${seg.segmentName}" in the structure`);
      return { ...seg, lanes: { ...seg.lanes, [lane]: { bars: sequenceBars(ctx.timeSignature, segment, segmentType(seg.segmentName), figure) } } };
    }),
  };
}
