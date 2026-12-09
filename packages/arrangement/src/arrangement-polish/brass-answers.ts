// Schlager brass answers the vocal (owner 2026-12-09, "If I was boss": the brass "doesn't feel quite right"; the
// reference "Villa in der Schlossallee", chorus from 0:48, "does this well"). Measured on the reference's chorus
// (Demucs stems, beat grid; ~/casperaki-data/brass-reference): no stabs while she sings; when a line ends and she
// breathes, one bright stab on the next beat, about a beat long, gone before the next line (beat 3 of every other bar).
//
// So where the brass plays comes from the vocal, not from the pattern: the earlier rule (follow-melody.ts
// followBrassBar) kept the pattern's hits that fell near the vocal's accents, which put stabs on top of the singer and
// left the breaths empty wherever the pattern had nothing. Here:
//   - while the vocal sings, the brass is silent;
//   - a gap of a beat or more after a line: a stab on the first beat after the line ends (on the line's end when it
//     ends on a beat), a beat long at most, ending before the next line starts;
//   - a break of a bar or more: a second stab two beats after the first (accents, not a phrase: owner 2026-12-08, "it
//     should also be accents based on the original pattern, not a whole phrase");
//   - each stab is the pattern's own voicing (its notes in that bar, the hit nearest the stab's beat), on the chord at
//     the stab's beat: the pattern decides how the brass sounds, the vocal when it plays;
//   - a section nobody sings in keeps its pattern as written.
// The brass also plays in every chorus (Schlager's legacy roster brought brass in only as a verse's extra part).
// Only songs with the mark (BRASS_ANSWERS_PARAM: fresh Schlager songs); others keep the rule they were made with.

import { formatBarBeat, parseBarBeat } from '@casperaki/music-theory';

import type { GeneratorContext } from '../context.js';
import type { BarPattern } from '../patterns/types.js';
import type { SelectionResult } from '../selection/types.js';
import type { VocalBar } from '../vocals/types.js';
import { segmentType } from './segment-type.js';

export const BRASS_ANSWERS_PARAM = 'brassAnswers';

export const brassAnswersOn = (ctx: GeneratorContext): boolean => ctx.params.params?.[BRASS_ANSWERS_PARAM] === true;

const BEATS_PER_BAR = 4;
/** The shortest breath the brass answers (beats). */
const MIN_GAP = 1;
/** A stab's longest length, and its shortest (beats). */
const STAB = 1;
const MIN_STAB = 0.5;
/** A break this long (beats) gets a second stab, this many beats after the first. */
const LONG_BREAK = 4;
const SECOND_STAB_AFTER = 2;
const EPS = 1e-9;

export interface Answer {
  /** Beats from the section's start (a whole beat). */
  readonly at: number;
  readonly length: number;
}

/** The lead's sounding stretches in a section, merged where they touch or overlap, in beats from its start. */
function sungSpans(lead: readonly VocalBar[]): [number, number][] {
  const notes: [number, number][] = [];
  lead.forEach((bar, b) => {
    for (const [key, evs] of Object.entries(bar.notes)) {
      for (const e of evs ?? []) {
        const start = b * BEATS_PER_BAR + parseBarBeat(key);
        notes.push([start, start + (e.duration ?? 0)]);
      }
    }
  });
  notes.sort((x, y) => x[0] - y[0]);
  const spans: [number, number][] = [];
  for (const [s, e] of notes) {
    const last = spans[spans.length - 1];
    if (last && s <= last[1] + EPS) last[1] = Math.max(last[1], e);
    else spans.push([s, e]);
  }
  return spans;
}

/** Where the brass answers a section's lead (`bars` bars long): one stab per breath of a beat or more, two in a break
 *  of a bar or more. Empty when nothing is sung. */
export function brassAnswers(lead: readonly VocalBar[], bars: number): Answer[] {
  const spans = sungSpans(lead);
  const end = bars * BEATS_PER_BAR;
  const out: Answer[] = [];
  spans.forEach(([, lineEnd], i) => {
    const next = Math.min(spans[i + 1]?.[0] ?? end, end);
    if (next - lineEnd < MIN_GAP - EPS) return;
    const stab = (at: number) => {
      const room = next - at;
      if (room >= MIN_STAB - EPS) out.push({ at, length: Math.min(STAB, room) });
    };
    const first = Math.ceil(lineEnd - EPS);
    stab(first);
    if (next - lineEnd >= LONG_BREAK - EPS) stab(first + SECOND_STAB_AFTER);
  });
  return out;
}

type Event = Record<string, unknown>;

/** The pattern's hits in a bar, as [beat, events], by beat. */
const hitsOf = (bar: BarPattern | undefined): [number, Event[]][] =>
  Object.entries(bar?.notes ?? {})
    .map(([k, evs]) => [parseBarBeat(k), (evs ?? []) as Event[]] as [number, Event[]])
    .filter(([, evs]) => evs.length > 0)
    .sort((x, y) => x[0] - y[0]);

/** The voicing a stab in bar `b` at `beat` takes: the pattern's hit nearest it in that bar, else in the nearest bar
 *  that has one (undefined when the pattern is empty). */
function voicingFor(pattern: readonly BarPattern[], b: number, beat: number): Event[] | undefined {
  for (let d = 0; d < pattern.length; d++) {
    for (const k of d === 0 ? [b] : [b - d, b + d]) {
      const hits = hitsOf(pattern[k]);
      if (hits.length === 0) continue;
      return hits.reduce((best, h) => (Math.abs(h[0] - beat) < Math.abs(best[0] - beat) ? h : best))[1];
    }
  }
  return undefined;
}

/** A section's brass: the answers to its lead in the pattern's voicing (`chords`: each bar's chord per beat). A section
 *  with nothing sung keeps the pattern. */
export function brassAnswerBars(pattern: readonly BarPattern[], lead: readonly VocalBar[], chords: readonly (readonly string[])[]): BarPattern[] {
  const answers = brassAnswers(lead, pattern.length);
  if (sungSpans(lead).length === 0) return pattern as BarPattern[];
  const out: BarPattern[] = pattern.map(() => ({ notes: {} }) as BarPattern);
  for (const { at, length } of answers) {
    const b = Math.floor(at / BEATS_PER_BAR);
    const beat = at - b * BEATS_PER_BAR;
    const voicing = voicingFor(pattern, b, beat);
    if (!voicing) continue;
    const barChords = chords[b];
    const chord = barChords?.[Math.min(barChords.length - 1, Math.floor(beat))];
    if (!chord) throw new Error(`brass answers: bar ${b + 1} has no chord at beat ${beat + 1}`);
    const events = voicing.map((e) => {
      if (e['type'] !== 'noteRelative') throw new Error(`brass answers: the brass pattern has a "${String(e['type'])}" note; answers re-chord noteRelative notes only`);
      return { ...e, chord, duration: length };
    });
    (out[b]!.notes as Record<string, unknown[]>)[formatBarBeat(beat)] = events;
  }
  return out;
}

/** The selection with every brass lane also playing in every chorus. */
export function brassInChoruses(selection: SelectionResult): SelectionResult {
  const brass = selection.instruments.filter((i) => i.family === 'popBrass').map((i) => i.lane);
  if (brass.length === 0) return selection;
  return {
    ...selection,
    segments: selection.segments.map((s) =>
      segmentType(s.segmentName) === 'chorus' ? { ...s, activeLanes: [...s.activeLanes, ...brass.filter((l) => !s.activeLanes.includes(l))] } : s,
    ),
  };
}
