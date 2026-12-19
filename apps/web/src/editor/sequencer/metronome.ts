// Learn's click (owner 2026-11-29: "we should have a click/metronome optional"): a click on every beat of the player's
// own audio clock (an accent on each bar's first beat), scheduled a little ahead, following the loop back to its start.
// It clicks on the metre's pulse: every beat in common time and three-four, the dotted quarter in six-eight (beats 0
// and 1.5 of a bar). The schools use it too (the piano school's exercises are in three-four or common time).

import { useEffect } from 'react';

import { beatsPerPulse, pulsesPerBar, type TimeSignature } from '@casperaki/song-schema/time-signature';

import type { LivePlayer } from '../../audio/livePlayer';
import { click } from '../../audio/recorder';

const AHEAD_SEC = 0.15;

/** The clicks (beats from the song's start: quarter notes, so 1.5 in 6/8) that fall within the next `ahead` seconds from
 *  `pos` (song seconds), a loop running from `loop.start` to `loop.end` wrapping round; each with how far from now it
 *  is and whether it starts a bar of `ts`. */
export function beatsAhead(
  pos: number,
  ahead: number,
  secPerBeat: number,
  loop: { start: number; end: number } | undefined,
  ts: TimeSignature,
): { beat: number; inSec: number; accent: boolean }[] {
  const perBar = pulsesPerBar(ts);
  const secPerClick = secPerBeat * beatsPerPulse(ts);
  const out: { beat: number; inSec: number; accent: boolean }[] = [];
  const upTo = (from: number, to: number, offset: number) => {
    for (let k = Math.ceil(from / secPerClick - 1e-9); k * secPerClick < to - 1e-9; k++) {
      const pulse = k + 0; // (+0: no -0 from Math.ceil of a hair below 0)
      out.push({ beat: pulse * beatsPerPulse(ts), inSec: offset + k * secPerClick - from, accent: pulse % perBar === 0 });
    }
  };
  if (!loop || pos + ahead <= loop.end) upTo(pos, pos + ahead, 0);
  else {
    upTo(pos, loop.end, 0);
    upTo(loop.start, loop.start + (pos + ahead - loop.end), loop.end - pos);
  }
  return out;
}

/** The count-in before a take: `bars` bars of clicks of `ts` from context time `start` (4, 3 or 2 a bar), the first
 *  of each bar accented. The take starts where the last bar ends. */
export function countInClicks(start: number, secPerBeat: number, ts: TimeSignature, bars: number): { at: number; accent: boolean }[] {
  if (!(secPerBeat > 0)) throw new Error(`countInClicks: ${secPerBeat} seconds a beat is not a tempo`);
  if (!Number.isInteger(bars) || bars < 1) throw new Error(`countInClicks: ${bars} is not a number of bars`);
  const perBar = pulsesPerBar(ts);
  const secPerClick = secPerBeat * beatsPerPulse(ts);
  return Array.from({ length: bars * perBar }, (_, k) => ({ at: start + k * secPerClick, accent: k % perBar === 0 }));
}

/** Clicks on the player's beats while it plays and `click` is on. */
export function useMetronome({ click: on, timeSignature, bpm, player }: { click: boolean; timeSignature: TimeSignature; bpm: number; player: LivePlayer }): void {
  useEffect(() => {
    if (!on) return;
    const ctx = player.audioContext();
    const spb = 60 / bpm;
    const scheduled = new Set<number>();
    const id = window.setInterval(() => {
      const st = player.getState();
      if (st.status !== 'playing') return;
      // A take's player begins at a set time (its count-in before it): its beats are counted from then.
      const startsIn = player.startsIn();
      if (startsIn > AHEAD_SEC) return;
      const loop = st.looping ? st.loopRange : undefined;
      for (const b of beatsAhead(player.renderPosition(), AHEAD_SEC - startsIn, spb, loop, timeSignature)) {
        const at = ctx.currentTime + startsIn + b.inSec;
        const key = Math.round(at * 200);
        if (scheduled.has(key)) continue;
        scheduled.add(key);
        click(ctx, at, b.accent);
      }
      if (scheduled.size > 512) scheduled.clear();
    }, 25);
    return () => window.clearInterval(id);
  }, [on, timeSignature, bpm, player]);
}
