// A recipe lesson's chorus string accents (Casperaki Pop, owner 2026-12-04, "Hold Me Now 2"). The strings the lesson
// adds to the choruses (selection: chorusStringAccentsOn) play their bank pattern's chords only as a few short stabs on
// syncopated positions: "the strings should add accents but not another pattern". They rest in the last bar of each
// 4-bar phrase ("get rid of the strings at the end of the first half and end of the chorus"), and the chord's low
// doubling is left out (tighter stabs). The owner's approved rhythm is drawn most often; two neighbours keep variety.

import type { NoteEvent } from '@casperaki/song-schema';

import type { GeneratorContext } from '../context.js';
import { addNoteEvent, emptyBarPattern } from '../patterns/shared.js';
import type { BarPattern, PatternResult } from '../patterns/types.js';
import { chorusStringAccentsOn } from '../selection/index.js';
import type { SelectionResult } from '../selection/types.js';
import { segmentType } from './segment-type.js';

/** Two-bar rhythms (beats of each bar) of the stabs, around a pop kick on 1, the "and" of 2 and 3, snare on 2 and 4. */
export const ACCENT_RHYTHMS: readonly { readonly bars: readonly (readonly number[])[]; readonly weight: number }[] = [
  { bars: [[0, 1.5, 3.5], [2.5]], weight: 2 }, // the owner's ("drive3 accents": "sounds best")
  { bars: [[0, 1.5, 3.5], [0.75]], weight: 1 },
  { bars: [[0, 0.75, 2.5], [1.5]], weight: 1 },
];
const STAB_BEATS = 0.25;
/** Voices this far below middle C or lower are the pattern's low doubling of the chord, left out of the stabs. */
const LOWEST_VOICE = -20;
const PHRASE_BARS = 4;

type Relative = Extract<NoteEvent, { type: 'noteRelative' }>;

function relativeEvents(bar: BarPattern, segment: string, lane: string): [number, Relative[]][] {
  return Object.entries(bar.notes)
    .map(([key, events]): [number, Relative[]] => {
      const rel = (events ?? []).map((e) => {
        if (e.type !== 'noteRelative' || e.distanceFromMiddleC === undefined) {
          throw new Error(`string accents: ${segment}'s "${lane}" has a ${e.type} event without a distance from middle C; the accents need the string bank's chord notes`);
        }
        return e;
      });
      return [Number.parseFloat(key), rel];
    })
    .sort((a, b) => a[0] - b[0]);
}

/** The bar's stabs at `beats`: each the chord sounding there, voiced as the pattern's nearest full chord before it
 *  (before the bar's first event or chord: the first one's). */
function accentBar(bar: BarPattern, beats: readonly number[], segment: string, lane: string): BarPattern {
  const events = relativeEvents(bar, segment, lane);
  const chords = events.filter(([, es]) => es.length >= 3);
  if (chords.length === 0) throw new Error(`string accents: ${segment}'s "${lane}" has a bar with no chord to stab`);
  const out = emptyBarPattern();
  for (const beat of beats) {
    const sounding = [...events].reverse().find(([b]) => b <= beat) ?? events[0]!;
    const chord = sounding[1][0]!.chord;
    const voicing = ([...chords].reverse().find(([b]) => b <= beat) ?? chords[0]!)[1].filter((e) => e.distanceFromMiddleC! > LOWEST_VOICE);
    for (const e of voicing) addNoteEvent(out, beat, { ...e, chord, duration: STAB_BEATS });
  }
  return out;
}

export function applyStringAccents(ctx: GeneratorContext, selection: SelectionResult, patterns: PatternResult): PatternResult {
  if (!chorusStringAccentsOn(ctx)) return patterns;
  const lane = selection.instruments.find((i) => i.family === 'popStrings')?.lane;
  if (!lane) throw new Error('string accents: the song has the chorus string accents but no strings lane');
  const rng = ctx.rng.fork('recipe/chorus-string-accents/rhythm');
  const total = ACCENT_RHYTHMS.reduce((sum, r) => sum + r.weight, 0);
  let draw = rng.next() * total;
  const rhythm = ACCENT_RHYTHMS.find((r) => (draw -= r.weight) < 0);
  if (!rhythm) throw new Error('string accents: the rhythm draw fell outside the weights');
  return {
    segments: patterns.segments.map((seg) => {
      const part = seg.lanes[lane];
      if (!part || segmentType(seg.segmentName) !== 'chorus') return seg;
      const bars = part.bars.map((bar, b) =>
        (b + 1) % PHRASE_BARS === 0 ? emptyBarPattern() : accentBar(bar, rhythm.bars[b % rhythm.bars.length]!, seg.segmentName, lane),
      );
      return { ...seg, lanes: { ...seg.lanes, [lane]: { bars } } };
    }),
  };
}
