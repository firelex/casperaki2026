// The song's metre (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md): the one module that answers
// metre questions, for every package. A beat is a quarter note in every metre and `bpm` counts quarter notes; a bar
// is 4 beats in 4/4 and 3 in both 3/4 and 6/8. A song file carries `timeSignature: '3/4' | '6/8'`; a file without one
// is 4/4 (it is never written for 4/4, so every 4/4 song file stays as it was).
//
// The only place "no metre means 4/4" is allowed is reading the song file (timeSignatureOf). Every helper here takes
// the metre explicitly and throws on a missing or unknown one. Pure and browser-safe.
//
// packages/music-theory/src/time.ts keeps its own copy of beatsPerBar (music-theory does not depend on this package);
// this file is the source: change both together.

import { z } from 'zod';

export const TIME_SIGNATURES = ['4/4', '3/4', '6/8'] as const;
export type TimeSignature = (typeof TIME_SIGNATURES)[number];

/** Common time, the metre of every song file without a `timeSignature`. */
export const FOUR_FOUR: TimeSignature = TIME_SIGNATURES[0];

/** The song file's field: only the metres other than 4/4 are written. */
export const StoredTimeSignatureSchema = z.enum(['3/4', '6/8']);
export type StoredTimeSignature = z.infer<typeof StoredTimeSignatureSchema>;

const EPS = 1e-9;

/** A metre from outside (a request, a recipe, a file): one of TIME_SIGNATURES, else an error. */
export function parseTimeSignature(value: unknown): TimeSignature {
  if (typeof value === 'string' && (TIME_SIGNATURES as readonly string[]).includes(value)) return value as TimeSignature;
  throw new Error(`unknown time signature "${String(value)}"`);
}

/** The song's metre: its `timeSignature`, 4/4 when the file has none. The one place a missing metre means 4/4. */
export function timeSignatureOf(song: { readonly timeSignature?: '3/4' | '6/8' }): TimeSignature {
  const stored: unknown = song.timeSignature;
  if (stored === undefined) return '4/4';
  if (stored === '3/4' || stored === '6/8') return stored;
  throw new Error(`unknown stored time signature "${String(stored)}" (a song file holds "3/4" or "6/8", or nothing for 4/4)`);
}

/** The song with its metre set: `timeSignature` written for 3/4 and 6/8, removed for 4/4. */
export function withTimeSignature<T extends object>(song: T, ts: TimeSignature): T {
  const metre = parseTimeSignature(ts);
  const out = { ...song } as T & { timeSignature?: StoredTimeSignature };
  if (metre === '4/4') delete out.timeSignature;
  else out.timeSignature = metre;
  return out;
}

/** Beats (quarter notes) in a bar. */
export function beatsPerBar(ts: TimeSignature): 3 | 4 {
  switch (parseTimeSignature(ts)) {
    case '4/4':
      return 4;
    case '3/4':
    case '6/8':
      return 3;
  }
}

/** Pulses (counted beats) in a bar: 4 quarters, 3 quarters, 2 dotted quarters. A bar's `chords` has one per pulse. */
export function pulsesPerBar(ts: TimeSignature): 4 | 3 | 2 {
  switch (parseTimeSignature(ts)) {
    case '4/4':
      return 4;
    case '3/4':
      return 3;
    case '6/8':
      return 2;
  }
}

/** Beats (quarter notes) in a pulse: 1, or 1.5 (a dotted quarter) in 6/8. */
export function beatsPerPulse(ts: TimeSignature): 1 | 1.5 {
  return parseTimeSignature(ts) === '6/8' ? 1.5 : 1;
}

function checkBeatInBar(ts: TimeSignature, beatInBar: number, what: string): void {
  if (!Number.isFinite(beatInBar) || beatInBar < -EPS || beatInBar >= beatsPerBar(ts) - EPS) {
    throw new Error(`${what}: beat ${beatInBar} is not inside a ${ts} bar (0 up to ${beatsPerBar(ts)})`);
  }
}

/**
 * The chord sounding at `beatInBar` of a bar whose `chords` has one entry per pulse. 4/4 reads as it always has (the
 * entry of the beat, the last one when the bar has fewer). 3/4 and 6/8 need exactly one chord per pulse.
 */
export function chordAtBeat(ts: TimeSignature, chords: readonly string[], beatInBar: number): string {
  if (chords.length === 0) throw new Error('chordAtBeat: the bar has no chords');
  if (parseTimeSignature(ts) === '4/4') return chords[Math.min(chords.length - 1, Math.floor(beatInBar))]!;
  if (chords.length !== pulsesPerBar(ts)) throw new Error(`chordAtBeat: a ${ts} bar needs ${pulsesPerBar(ts)} chords, this one has ${chords.length}`);
  checkBeatInBar(ts, beatInBar, 'chordAtBeat');
  return chords[Math.floor(beatInBar / beatsPerPulse(ts) + EPS)]!;
}

const near = (a: number, b: number) => Math.abs(a - b) < EPS;

/** How strong a beat of the bar is: 4/4 strong on 1, medium on 3; 3/4 strong on 1; 6/8 strong on eighth 1, medium on
 *  eighth 4 (beat 1.5); every other place weak. */
export function beatStrength(ts: TimeSignature, beatInBar: number): 'strong' | 'medium' | 'weak' {
  const metre = parseTimeSignature(ts);
  if (!Number.isFinite(beatInBar)) throw new Error(`beatStrength: beat ${beatInBar} is not a number`);
  if (near(beatInBar, 0)) return 'strong';
  if (metre === '4/4' && near(beatInBar, 2)) return 'medium';
  if (metre === '6/8' && near(beatInBar, 1.5)) return 'medium';
  return 'weak';
}

/** Drum grid steps in a bar: 8 a beat on the legacy grid (32 in 4/4), 48 a beat on the fine grid (192 in 4/4). */
export function drumStepsPerBar(ts: TimeSignature, grid: 'legacy' | 'fine'): number {
  if (grid === 'legacy') return beatsPerBar(ts) * 8;
  if (grid === 'fine') return beatsPerBar(ts) * 48;
  throw new Error(`drumStepsPerBar: unknown drum grid "${String(grid)}"`);
}

/** A bar's length in seconds at `bpm` quarter notes a minute. */
export function secondsPerBar(ts: TimeSignature, bpm: number): number {
  if (!(bpm > 0)) throw new Error(`secondsPerBar: bpm ${bpm} must be positive`);
  return (beatsPerBar(ts) * 60) / bpm;
}

/** A lyric line's length in beats: 2 bars of 4/4, 4 bars of 3/4, 2 bars of 6/8. */
export function lineBeats(ts: TimeSignature): 8 | 12 | 6 {
  switch (parseTimeSignature(ts)) {
    case '4/4':
      return 8;
    case '3/4':
      return 12;
    case '6/8':
      return 6;
  }
}

/** The tempo as a musician reads it: quarter-note bpm, but dotted quarters in 6/8 (bpm x 2/3, rounded). */
export function shownTempo(ts: TimeSignature, bpm: number): { value: number; unit: 'quarter' | 'dotted quarter' } {
  if (!(bpm > 0)) throw new Error(`shownTempo: bpm ${bpm} must be positive`);
  if (parseTimeSignature(ts) === '6/8') return { value: Math.round((bpm * 2) / 3), unit: 'dotted quarter' };
  return { value: bpm, unit: 'quarter' };
}

/** A beat counted from a start (bar 0, beat 0) as the bar it falls in and the beat in that bar. */
export function splitBeat(ts: TimeSignature, absoluteBeat: number): { bar: number; beat: number } {
  if (!Number.isFinite(absoluteBeat)) throw new Error(`splitBeat: beat ${absoluteBeat} is not a number`);
  const per = beatsPerBar(ts);
  const bar = Math.floor(absoluteBeat / per + EPS);
  return { bar, beat: Math.round((absoluteBeat - bar * per) * 1e6) / 1e6 };
}

/** Why a loop (a tempo-matched recording: a percussion or tonal loop, a percussion fill or build-up) cannot go into a
 *  song of another metre: the words the user sees, in the brain's refusal and the sound picker alike. */
export function loopMetreRefusal(loop: TimeSignature, song: TimeSignature): string {
  return `This loop is in ${parseTimeSignature(loop)}; this song is in ${parseTimeSignature(song)}.`;
}
