// How the editor counts and shows the song's metre (docs/superpowers/plans/2026-12-19-three-four-six-eight): the
// transport's bar.count readout, the ruler's and the canvas's beat ticks, and the tempo shown. A beat stays a quarter
// note everywhere (positions are quarter-note beats from the song start); only the counting differs: 4/4 and 3/4 count
// quarters, 6/8 counts eighths (bar.1 to bar.6) and pulses on the dotted quarter (beats 0 and 1.5 of a bar).

import { beatsPerBar, beatsPerPulse, pulsesPerBar, shownTempo, splitBeat, type TimeSignature } from '@casperaki/song-schema/time-signature';

/** Ticks in a quarter-note beat (the transport's third field). */
export const TICKS_PER_BEAT = 960;

/** The note a bar is counted in, in beats: a quarter in 4/4 and 3/4, an eighth in 6/8. */
export function countBeats(ts: TimeSignature): 1 | 0.5 {
  return beatsPerPulse(ts) === 1.5 ? 0.5 : 1;
}

/** Counts in a bar: 4, 3, or 6 eighths in 6/8. */
export function countsPerBar(ts: TimeSignature): number {
  return Math.round(beatsPerBar(ts) / countBeats(ts));
}

/** A position (quarter-note beats from the song start, not negative) as the transport reads it: bar and count from 1,
 *  and the ticks into the count (TICKS_PER_BEAT a quarter note, so an eighth of 6/8 has half as many). */
export function barCount(ts: TimeSignature, beatsFromStart: number): { bar: number; count: number; ticks: number } {
  if (!(beatsFromStart >= 0)) throw new Error(`barCount: beat ${beatsFromStart} is not a place in the song`);
  const { bar, beat } = splitBeat(ts, beatsFromStart);
  const unit = countBeats(ts);
  const count = Math.min(countsPerBar(ts) - 1, Math.floor(beat / unit + 1e-9));
  const ticks = Math.floor((beat - count * unit) * TICKS_PER_BEAT + 1e-6);
  return { bar: bar + 1, count: count + 1, ticks };
}

/** A position in bars (a fraction of a bar past a bar line) as "bar|count", from 1 ("9|1"; "9|4" is the fourth eighth
 *  of bar 9 in 6/8). */
export function fmtBar(ts: TimeSignature, bar: number): string {
  const whole = Math.floor(bar + 1e-6);
  const count = Math.round((bar - whole) * countsPerBar(ts)) + 1;
  return `${whole + 1}|${count}`;
}

/** The beat ticks of `totalBars` bars: one on every pulse of the metre (every beat in 4/4 and 3/4, every dotted
 *  quarter in 6/8), in quarter-note beats from the start; `barLine` on each bar's first. */
export function pulseTicks(ts: TimeSignature, totalBars: number): { beat: number; barLine: boolean }[] {
  const per = pulsesPerBar(ts);
  const step = beatsPerPulse(ts);
  return Array.from({ length: totalBars * per }, (_, k) => ({ beat: k * step, barLine: k % per === 0 }));
}

/** The tempo as shown: quarter-note bpm ("120"), the dotted quarter in 6/8 ("80 ♩."). */
export function tempoText(ts: TimeSignature, bpm: number): string {
  const t = shownTempo(ts, bpm);
  return t.unit === 'dotted quarter' ? `${t.value} ♩.` : String(t.value);
}
