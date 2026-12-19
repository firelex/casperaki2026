// A recipe's chord stabs by role (EDM, owner 2026-12-02: "the instrument picker (which instruments, which combinations,
// which get doubled) and making the patterns work with each other is key"; docs/71-edm-club.md). In each section:
//   - the rhythm part is the plucked synth, or the keys when there is no pluck: it plays the section type's stab
//     rhythm (drawn per song), or its own library pattern when the draw is 'library';
//   - in the drop the lead either doubles the rhythm part's stabs an octave up (a layered drop) or answers with its
//     own sparser stabs; a second lead layers the first. Outside the drop a lead keeps its library pattern;
//   - everything else (the pad, keys that are not the rhythm part) keeps its library pattern.
// Doubling is therefore always deliberate: the same rhythm, an octave apart or layered in unison.

import { parseChord, type Rng } from '@casperaki/music-theory';
import { beatsPerBar, chordAtBeat, MidiNoteSchema, parseTimeSignature, TIME_SIGNATURES, type Segment, type SongStructure, type StabRhythm, type TimeSignature } from '@casperaki/song-schema';

import { recipeLessons, type GeneratorContext } from '../context.js';
import type { VocalResult } from '../vocals/types.js';
import type { SelectionResult } from '../selection/types.js';
import { addNoteEvent, emptyBarPattern } from '../patterns/shared.js';
import type { BarPattern, PatternResult } from '../patterns/types.js';
import { segmentType } from './segment-type.js';

/** Stab chords sit in C4..B4, close voiced, so they move smoothly from chord to chord; a doubling lead an octave up. */
const STAB_LOW = 60;
const OCTAVE = 12;
/** In the drop, the lead doubles the rhythm part this often; otherwise it answers with its own sparser stabs. */
const LEAD_DOUBLES_SHARE = 0.6;

type Stab = Exclude<StabRhythm, 'library'>;
const [COMMON, THREE_FOUR, SIX_EIGHT] = TIME_SIGNATURES;
const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** Stab starts (beats in a four-four bar) by rhythm; every stab a 16th long. */
const STAB_STARTS: Readonly<Record<Stab, readonly number[]>> = {
  offbeat: [0.5, 1.5, 2.5, 3.5],
  eighths: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
  eAnd: [0, 1, 2, 3].flatMap((b) => [b + 0.25, b + 0.5]),
  threeThreeTwo: [0, 0.75, 1.5, 2, 2.75, 3.5],
};
/** The same rhythms in a three-four bar: the off-beat eighths, every eighth, the e and the and of each beat, and dotted
 *  eighths across the bar (twelve sixteenths do not split 3-3-2). */
const STAB_STARTS_3_4: Readonly<Record<Stab, readonly number[]>> = {
  offbeat: [0.5, 1.5, 2.5],
  eighths: [0, 0.5, 1, 1.5, 2, 2.5],
  eAnd: [0, 1, 2].flatMap((b) => [b + 0.25, b + 0.5]),
  threeThreeTwo: [0, 0.75, 1.5, 2.25],
};
/** In a six-eight bar: off the two dotted-quarter pulses (eighths 2, 3, 5 and 6), every eighth, the sixteenth after each
 *  eighth of a pulse's first half, and dotted eighths across the bar. */
const STAB_STARTS_6_8: Readonly<Record<Stab, readonly number[]>> = {
  offbeat: [0.5, 1, 2, 2.5],
  eighths: [0, 0.5, 1, 1.5, 2, 2.5],
  eAnd: [0.25, 0.75, 1.75, 2.25],
  threeThreeTwo: [0, 0.75, 1.5, 2.25],
};

/** A stab rhythm's starts in a bar of the metre `ts`. */
function stabStarts(ts: TimeSignature, rhythm: Stab): readonly number[] {
  switch (parseTimeSignature(ts)) {
    case COMMON:
      return STAB_STARTS[rhythm];
    case THREE_FOUR:
      return STAB_STARTS_3_4[rhythm];
    case SIX_EIGHT:
      return STAB_STARTS_6_8[rhythm];
  }
}
const STAB_LENGTH = 0.25;
const SIXTEENTHS_PER_BEAT = 4;
/** The lead's answer to each rhythm: sparser, and off the rhythm part's own hits where it can be. */
const ANSWER: Readonly<Record<Stab, Stab>> = {
  offbeat: 'threeThreeTwo',
  eighths: 'offbeat',
  eAnd: 'offbeat',
  threeThreeTwo: 'offbeat',
};

/** A chord-stab sound (catalogue `info` "chord stab, ...", docs/74) sounds its whole chord on every note: it plays the
 *  chord's root alone. */
const isChordStab = (info: string | null | undefined) => (info ?? '').startsWith('chord stab');

function stabBars(ts: TimeSignature, segment: Segment, rhythm: Stab, lift: number, rootOnly = false): BarPattern[] {
  return segment.bars.map((bar, b) => {
    const out = emptyBarPattern();
    for (const beat of stabStarts(ts, rhythm)) {
      const symbol = bar.chords.length > 0 ? chordAtBeat(ts, bar.chords, beat) : undefined;
      if (!symbol) throw new Error(`club lines: segment "${segment.name}" bar ${b} has no chord`);
      const chord = parseChord(symbol);
      const pcs = rootOnly ? [mod12(chord.root)] : [...new Set(chord.intervals.map((iv) => mod12(chord.root + iv)))];
      for (const pc of pcs) addNoteEvent(out, beat, { type: 'note', note: MidiNoteSchema.parse(STAB_LOW + lift + pc), duration: STAB_LENGTH });
    }
    return out;
  });
}

/** The simmering arpeggio: every 16th a note of the bar's chord, up through two octaves and down again (a chord-stab
 *  sound, which sounds its whole chord on every note, pulses the root in two octaves). */
function arpBars(ts: TimeSignature, segment: Segment, rootOnly = false): BarPattern[] {
  return segment.bars.map((bar, b) => {
    const out = emptyBarPattern();
    for (let step = 0; step < beatsPerBar(ts) * SIXTEENTHS_PER_BEAT; step++) {
      const beat = step / SIXTEENTHS_PER_BEAT;
      const symbol = bar.chords.length > 0 ? chordAtBeat(ts, bar.chords, beat) : undefined;
      if (!symbol) throw new Error(`club lines: segment "${segment.name}" bar ${b} has no chord`);
      const chord = parseChord(symbol);
      const pcs = rootOnly ? [mod12(chord.root)] : [...new Set(chord.intervals.map((iv) => mod12(chord.root + iv)))].sort((x, y) => x - y);
      const ladder = [...pcs.map((pc) => STAB_LOW + pc), ...pcs.map((pc) => STAB_LOW + OCTAVE + pc)];
      const up = ladder.length > 2 ? [...ladder, ...ladder.slice(1, -1).reverse()] : ladder;
      addNoteEvent(out, beat, { type: 'note', note: MidiNoteSchema.parse(up[step % up.length]!), duration: 0.25 });
    }
    return out;
  });
}

/** The drop's lead playing the chorus's sung melody an octave up, looped over the drop's bars. */
function hookBars(segment: Segment, chorus: VocalResult['segments'][number]): BarPattern[] {
  if (chorus.bars.length === 0) throw new Error(`club lines: the chorus "${chorus.segmentName}" has no sung bars`);
  return segment.bars.map((_, b) => {
    const out = emptyBarPattern();
    for (const [beat, events] of Object.entries(chorus.bars[b % chorus.bars.length]!.notes)) {
      for (const e of events ?? []) {
        if (typeof e.note !== 'number') continue;
        addNoteEvent(out, Number(beat), { type: 'note', note: MidiNoteSchema.parse(e.note + OCTAVE), duration: e.duration });
      }
    }
    return out;
  });
}

interface Plan {
  readonly rhythm: StabRhythm | undefined;
  readonly leadDoubles: boolean;
}

/** The patterns with the recipe's stabs laid out by role. Unchanged without a recipe that asks for them. */
export function applyClubLines(ctx: GeneratorContext, structure: SongStructure, selection: SelectionResult, patterns: PatternResult, vocals?: VocalResult): PatternResult {
  const stabs = ctx.recipe?.stabs;
  if (!stabs) return patterns;
  const rng = ctx.rng.fork('recipe/club-lines');
  const familyOf = new Map(selection.instruments.map((s) => [s.lane, s.family]));
  const chordStab = new Set(selection.instruments.filter((s) => isChordStab(s.entry.info)).map((s) => s.lane));
  const byName = new Map(structure.map((s) => [s.name, s]));
  const plans = new Map<string, Plan>();
  const planFor = (type: string, r: Rng): Plan => {
    const known = plans.get(type);
    if (known) return known;
    const options = stabs[type as keyof typeof stabs];
    if (options && options.length === 0) throw new Error(`club lines: the recipe lists no stabs for "${type}"`);
    const t = r.fork(type);
    const plan = { rhythm: options ? t.pick(options) : undefined, leadDoubles: t.next() < LEAD_DOUBLES_SHARE };
    plans.set(type, plan);
    return plan;
  };
  return {
    segments: patterns.segments.map((seg) => {
      const segment = byName.get(seg.segmentName);
      if (!segment) throw new Error(`club lines: no section "${seg.segmentName}" in the structure`);
      const type = segmentType(seg.segmentName);
      const { rhythm, leadDoubles } = planFor(type, rng);
      const lessons = recipeLessons(ctx);
      const simmering = lessons?.simmer?.includes(type as NonNullable<typeof lessons.simmer>[number]) ?? false;
      const firstChorus = lessons?.dropHook ? vocals?.segments.find((v) => segmentType(v.segmentName) === 'chorus') : undefined;
      const lanes = Object.keys(seg.lanes);
      if (!rhythm || rhythm === 'library') {
        // The lesson's arpeggio and drop hook replace the library patterns of those lanes.
        const own: Record<string, { bars: BarPattern[] }> = {};
        if (simmering) for (const l of lanes.filter((x) => familyOf.get(x) === 'pluckedSynths')) own[l] = { bars: arpBars(ctx.timeSignature, segment, chordStab.has(l)) };
        if (firstChorus && type === 'bridge') for (const l of lanes.filter((x) => familyOf.get(x) === 'synths')) own[l] = { bars: hookBars(segment, firstChorus) };
        const stabbed = lanes.find((l) => chordStab.has(l) && !(l in own));
        if (stabbed) throw new Error(`club lines: the chord stab "${stabbed}" plays in "${seg.segmentName}", which has no stab rhythm (its library pattern would stack chords)`);
        return { ...seg, lanes: { ...seg.lanes, ...own } };
      }
      const ofFamily = (f: string) => lanes.filter((l) => familyOf.get(l) === f);
      const rhythmPart = ofFamily('pluckedSynths')[0] ?? ofFamily('keys')[0];
      const leads = type === 'bridge' ? ofFamily('synths') : [];
      const out: Record<string, { bars: BarPattern[] }> = {};
      if (rhythmPart) out[rhythmPart] = { bars: stabBars(ctx.timeSignature, segment, rhythm, 0, chordStab.has(rhythmPart)) };
      // Further plucks layer the rhythm part in unison.
      for (const l of ofFamily('pluckedSynths').slice(1)) out[l] = { bars: stabBars(ctx.timeSignature, segment, rhythm, 0, chordStab.has(l)) };
      const leadRhythm = leadDoubles || !rhythmPart ? rhythm : ANSWER[rhythm];
      for (const l of leads) out[l] = { bars: firstChorus ? hookBars(segment, firstChorus) : stabBars(ctx.timeSignature, segment, leadRhythm, OCTAVE) };
      if (simmering) for (const l of ofFamily('pluckedSynths')) out[l] = { bars: arpBars(ctx.timeSignature, segment, chordStab.has(l)) };
      return { ...seg, lanes: { ...seg.lanes, ...out } };
    }),
  };
}
