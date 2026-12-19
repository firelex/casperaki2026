// The brass writer's voicings and figures (docs/superpowers/specs/2026-12-09-brass-writer-design.md).
//
// Voicings are low (owner 2026-12-09: "I like the lower stabs better than the higher ones"): two or three closed notes
// near middle C, a solo instrument one. Notes are chord-relative: a `distanceFromMiddleC` the engine snaps to the
// nearest tone of the chord playing at the note's start. Slides and runs climb by scale steps, which the snap would
// undo, so they use the engine's chord-walk form: the chord's fifth above its root in the octave below middle C
// (octave 4, up, note 2), `offset` semitones away, snapped down to the scale. The engine cannot bend pitch, so a slide
// is a quick run of notes into the target.
//
// Lengths: a short stab half a beat at most (the Staccato track), a long stab up to two beats; slides, runs and swells
// are held (the Legato track). The engine gives chord-relative notes its own velocity by position, so a figure cannot
// set one.

import { formatBarBeat, type Rng } from '@casperaki/music-theory';
import { beatsPerBar, chordAtBeat, type TimeSignature } from '@casperaki/song-schema';

import type { BarPattern } from '../../patterns/types.js';
import type { BrassRole } from '../../selection/brass-pair.js';

export type FigureKind = 'shortStab' | 'longStab' | 'slide' | 'riff' | 'run' | 'swell';

export interface Figure {
  readonly kind: FigureKind;
  /** Beats from the section's start. */
  readonly at: number;
  /** Beats it may sound for, from `at`. */
  readonly room: number;
  /** A riff's onsets, or a short stab's hits, in beats from `at`. */
  readonly rhythm?: readonly number[];
  /** A short stab's hits, half a beat apart (1–3; 1 when absent), unless it has a `rhythm`. */
  readonly hits?: number;
  /** Semitones added to the voicing (Latin mambo's second, lower voicing). */
  readonly transpose?: number;
}

/** One note of a figure: a `distance` from middle C (snapped to the chord), or a scale `step` from the slide/run
 *  destination (chord-walk form; 0 is the destination itself). */
export interface Placed {
  readonly role: BrassRole;
  readonly at: number;
  readonly duration: number;
  readonly distance?: number;
  readonly step?: number;
}

const SHORT = 0.5;
const LONG = 2;
const SIXTEENTH = 0.25;
const EIGHTH = 0.5;
/** The room `hits` stabs half a beat apart need (beats): a double a beat, a triple a beat and a half (a single plays
 *  in whatever room it has, as short as it must be). */
export const roomForHits = (hits: number): number => hits * EIGHTH;
/** The room a short stab's rhythm needs: its last hit sounds a sixteenth at least. */
export const roomForRhythm = (rhythm: readonly number[]): number => rhythm[rhythm.length - 1]! + SIXTEENTH;
const MAX_RUN = 4;
const TOP = 4;
const BOTTOM = -5;

/** A low voicing, ascending distances from middle C: two or three notes 3–5 semitones apart, top ≤ E4, bottom ≥ G3;
 *  a solo instrument plays its top note alone. */
export function lowVoicing(rng: Rng, solo: boolean): number[] {
  const size = rng.pick([2, 3]);
  // the whole voicing fits between G3 and E4 (9 semitones)
  const gaps: number[] = [];
  for (let i = 1; i < size; i++) gaps.push(rng.int(3, Math.min(5, TOP - BOTTOM - gaps.reduce((a, b) => a + b, 0) - 3 * (size - 1 - i))));
  const span = gaps.reduce((a, b) => a + b, 0);
  const top = rng.int(Math.max(BOTTOM + span, -1), TOP);
  if (solo) return [top];
  const notes = [top];
  for (const g of gaps) notes.unshift(notes[0]! - g);
  return notes;
}

const chordOf = (voicing: readonly number[], role: BrassRole, at: number, duration: number): Placed[] =>
  voicing.map((distance) => ({ role, at, duration, distance }));

/** A figure's notes in the metre `ts` (a swell lasts a bar at most). Every note ends within the figure's room. */
export function placeFigure(f: Figure, given: readonly number[], rng: Rng, ts: TimeSignature): Placed[] {
  const voicing = f.transpose ? given.map((d) => d + f.transpose!) : given;
  switch (f.kind) {
    case 'shortStab': {
      // one, two or three hits ("it could be single, double or even triple", owner 2026-12-10), each sounding until the
      // next or a short stab's length (not clipped: "the double and triple patterns feel rushed")
      const hits = f.rhythm?.length ?? f.hits ?? 1;
      if (hits < 1 || hits > 3) throw new Error(`brass writer: a short stab has 1 to 3 hits, not ${hits}`);
      const offsets = f.rhythm ?? Array.from({ length: hits }, (_, i) => i * EIGHTH);
      if (f.rhythm ? f.room < roomForRhythm(f.rhythm) - 1e-9 : hits > 1 && f.room < roomForHits(hits) - 1e-9) {
        throw new Error(`brass writer: the stab's hits [${offsets.join(', ')}] do not fit in ${f.room} beats of room`);
      }
      return offsets.flatMap((o, i) =>
        chordOf(voicing, 'stabs', f.at + o, Math.min(SHORT, (i < hits - 1 ? offsets[i + 1]! : f.room) - o)),
      );
    }
    case 'longStab':
      return chordOf(voicing, 'long', f.at, Math.min(LONG, f.room));
    case 'swell':
      return chordOf(voicing, 'long', f.at, Math.min(beatsPerBar(ts), f.room));
    case 'slide': {
      if (f.room < 1) throw new Error(`brass writer: a slide needs a beat of room, it has ${f.room}`);
      const n = f.room >= 1.25 ? rng.pick([2, 3]) : 2;
      const run: Placed[] = Array.from({ length: n }, (_, i) => ({ role: 'long', at: f.at + i * SIXTEENTH, duration: SIXTEENTH, step: -(2 * (n - i) - 1) }));
      const at = f.at + n * SIXTEENTH;
      const duration = Math.min(LONG, f.room - n * SIXTEENTH);
      // the target: the voicing under the run's destination
      return [...run, ...chordOf(voicing.slice(0, -1), 'long', at, duration), { role: 'long', at, duration, step: 0 }];
    }
    case 'run': {
      const n = Math.min(MAX_RUN, Math.floor(f.room / EIGHTH));
      if (n < 2) throw new Error(`brass writer: a run needs a beat of room, it has ${f.room}`);
      const start = f.at + f.room - n * EIGHTH;
      return Array.from({ length: n }, (_, i) => ({ role: 'long', at: start + i * EIGHTH, duration: EIGHTH, step: -(2 * (n - i) - 1) }));
    }
    case 'riff': {
      const rhythm = f.rhythm;
      if (!rhythm || rhythm.length === 0) throw new Error('brass writer: a riff needs a rhythm');
      return rhythm.flatMap((o, i) => {
        const until = Math.min(rhythm[i + 1] ?? f.room, f.room);
        return until - o > 0 ? chordOf(voicing, 'stabs', f.at + o, Math.min(SHORT, until - o)) : [];
      });
    }
  }
}

/** The bars of one track (`role`) from placed notes, each on the chord at its own start (`chords`: per bar, a chord a
 *  pulse of the metre `ts`). */
export function toBars(placed: readonly Placed[], role: BrassRole, bars: number, chords: readonly (readonly string[])[], ts: TimeSignature): BarPattern[] {
  const out: BarPattern[] = Array.from({ length: bars }, () => ({ notes: {} }) as BarPattern);
  const perBar = beatsPerBar(ts);
  for (const p of [...placed].filter((x) => x.role === role).sort((a, b) => a.at - b.at)) {
    const b = Math.floor(p.at / perBar + 1e-9);
    const beat = p.at - b * perBar;
    const barChords = chords[b];
    const chord = barChords && barChords.length > 0 ? chordAtBeat(ts, barChords, beat + 1e-9) : undefined;
    if (b >= bars || !chord) throw new Error(`brass writer: bar ${b + 1} has no chord at beat ${beat + 1}`);
    const event =
      p.step !== undefined
        ? { type: 'noteRelative', chord, octave: 4, direction: 'up', note: 2, offset: p.step, duration: p.duration }
        : { type: 'noteRelative', chord, distanceFromMiddleC: p.distance, duration: p.duration };
    if (p.step === undefined && p.distance === undefined) throw new Error('brass writer: a note has neither a distance nor a step');
    const notes = out[b]!.notes as Record<string, unknown[]>;
    (notes[formatBarBeat(beat)] ??= []).push(event);
  }
  return out;
}
