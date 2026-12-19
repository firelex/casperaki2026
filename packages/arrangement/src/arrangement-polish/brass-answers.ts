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
//   - every other answer in a section, where it has a beat and a half of room, and every answer in a break of a bar or
//     more, is a bit more (owner 2026-12-09: "We always have a single stab now - maybe every other time, space
//     permitting, we can have a bit more"): the pattern's first hits (three at most) with their spacing, from the
//     answer's beat, as many as fit before the next line (accents from the pattern, not a phrase: owner 2026-12-08);
//   - a stab is the pattern's own voicing (its notes in that bar, the hit nearest the stab's beat), a bigger answer the
//     voicings of its hits, each on the chord at its beat: the pattern decides how the brass sounds, the vocal when;
//   - a section nobody sings in keeps its pattern as written.
// The brass also plays in every chorus (Schlager's legacy roster brought brass in only as a verse's extra part).
// Only songs with the mark (BRASS_ANSWERS_PARAM: fresh Schlager songs); others keep the rule they were made with.

import { formatBarBeat, parseBarBeat } from '@casperaki/music-theory';
import { beatsPerBar, chordAtBeat, type TimeSignature } from '@casperaki/song-schema';

import type { GeneratorContext } from '../context.js';
import type { BarPattern } from '../patterns/types.js';
import type { SelectionResult } from '../selection/types.js';
import type { VocalBar } from '../vocals/types.js';
import { segmentType } from './segment-type.js';

export const BRASS_ANSWERS_PARAM = 'brassAnswers';

export const brassAnswersOn = (ctx: GeneratorContext): boolean => ctx.params.params?.[BRASS_ANSWERS_PARAM] === true;

/** The shortest breath the brass answers (beats). */
const MIN_GAP = 1;
/** A stab's longest length, and its shortest (beats). */
const STAB = 1;
const MIN_STAB = 0.5;
/** The room (beats) a bigger answer needs, and its most hits. */
const BIG_ROOM = 1.5;
const BIG_HITS = 3;
const EPS = 1e-9;

export interface Answer {
  /** Beats from the section's start (a whole beat). */
  readonly at: number;
  /** Beats until the next line starts (or the section ends). */
  readonly room: number;
  /** A bit more than one stab: the pattern's first hits. */
  readonly big: boolean;
}

/** The lead's sounding stretches in a section of the metre `ts`, merged where they touch or overlap, in beats from its
 *  start. */
export function sungSpans(lead: readonly VocalBar[], ts: TimeSignature): [number, number][] {
  const perBar = beatsPerBar(ts);
  const notes: [number, number][] = [];
  lead.forEach((bar, b) => {
    for (const [key, evs] of Object.entries(bar.notes)) {
      for (const e of evs ?? []) {
        const start = b * perBar + parseBarBeat(key);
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

/** Where the brass answers a section's lead (`bars` bars of the metre `ts` long): once per breath of a beat or more,
 *  every other answer (with room) and every break of a bar or more a bigger one. Empty when nothing is sung. */
export function brassAnswers(lead: readonly VocalBar[], bars: number, ts: TimeSignature): Answer[] {
  const spans = sungSpans(lead, ts);
  const perBar = beatsPerBar(ts);
  const end = bars * perBar;
  const out: Answer[] = [];
  spans.forEach(([, lineEnd], i) => {
    const next = Math.min(spans[i + 1]?.[0] ?? end, end);
    if (next - lineEnd < MIN_GAP - EPS) return;
    const at = Math.ceil(lineEnd - EPS);
    const room = next - at;
    if (room < MIN_STAB - EPS) return;
    const turn = out.length % 2 === 1 || next - lineEnd >= perBar - EPS;
    out.push({ at, room, big: turn && room >= BIG_ROOM - EPS });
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

/** The pattern's hits an answer in bar `b` draws on: that bar's, else the nearest bar's that has some (empty when the
 *  pattern is). */
function hitsNear(pattern: readonly BarPattern[], b: number): [number, Event[]][] {
  for (let d = 0; d < pattern.length; d++) {
    for (const k of d === 0 ? [b] : [b - d, b + d]) {
      const hits = hitsOf(pattern[k]);
      if (hits.length > 0) return hits;
    }
  }
  return [];
}

/** An answer's hits as [beat from the section's start, the pattern's events, length]: one stab (the pattern's hit
 *  nearest the beat), or for a bigger one the pattern's first hits with their spacing, as many as fit. */
function answerHits(answer: Answer, hits: readonly [number, Event[]][], perBar: number): [number, Event[], number][] {
  const beat = answer.at % perBar;
  if (answer.big) {
    const fit = hits.map(([at, evs]) => [at - hits[0]![0], evs] as const).filter(([o]) => o + MIN_STAB <= answer.room + EPS).slice(0, BIG_HITS);
    if (fit.length >= 2) {
      return fit.map(([o, evs], i) => [answer.at + o, evs, Math.min(STAB, (fit[i + 1]?.[0] ?? answer.room) - o)]);
    }
  }
  const nearest = hits.reduce((best, h) => (Math.abs(h[0] - beat) < Math.abs(best[0] - beat) ? h : best));
  return [[answer.at, nearest[1], Math.min(STAB, answer.room)]];
}

/** A section's brass: the answers to its lead in the pattern's voicing (`chords`: each bar's chord per pulse of the
 *  metre `ts`). A section with nothing sung keeps the pattern. */
export function brassAnswerBars(pattern: readonly BarPattern[], lead: readonly VocalBar[], chords: readonly (readonly string[])[], ts: TimeSignature): BarPattern[] {
  const answers = brassAnswers(lead, pattern.length, ts);
  if (sungSpans(lead, ts).length === 0) return pattern as BarPattern[];
  const perBar = beatsPerBar(ts);
  const out: BarPattern[] = pattern.map(() => ({ notes: {} }) as BarPattern);
  for (const answer of answers) {
    const hits = hitsNear(pattern, Math.floor(answer.at / perBar));
    if (hits.length === 0) continue;
    for (const [at, voicing, length] of answerHits(answer, hits, perBar)) {
      const b = Math.floor(at / perBar);
      const beat = at - b * perBar;
      const barChords = chords[b];
      const chord = barChords && barChords.length > 0 ? chordAtBeat(ts, barChords, beat) : undefined;
      if (!chord) throw new Error(`brass answers: bar ${b + 1} has no chord at beat ${beat + 1}`);
      const events = voicing.map((e) => {
        if (e['type'] !== 'noteRelative') throw new Error(`brass answers: the brass pattern has a "${String(e['type'])}" note; answers re-chord noteRelative notes only`);
        return { ...e, chord, duration: length };
      });
      (out[b]!.notes as Record<string, unknown[]>)[formatBarBeat(beat)] = events;
    }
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
