// Learn's click (owner 2026-11-29: "we should have a click/metronome optional"): a click on every beat of the player's
// own audio clock (an accent on each bar's first beat), scheduled a little ahead, following the loop back to its start.

import { useEffect } from 'react';

import type { LivePlayer } from '../../audio/livePlayer';
import { click } from '../../audio/recorder';

const AHEAD_SEC = 0.15;
const BEATS_PER_BAR = 4;

/** The beats (song seconds and beat numbers) that fall within the next `ahead` seconds from `pos`, a loop running
 *  from `loop.start` to `loop.end` wrapping round; each with how far from now it is. */
export function beatsAhead(pos: number, ahead: number, secPerBeat: number, loop: { start: number; end: number } | undefined): { beat: number; inSec: number }[] {
  const out: { beat: number; inSec: number }[] = [];
  const upTo = (from: number, to: number, offset: number) => {
    for (let k = Math.ceil(from / secPerBeat - 1e-9) + 0; k * secPerBeat < to - 1e-9; k++) out.push({ beat: k, inSec: offset + k * secPerBeat - from });
  };
  if (!loop || pos + ahead <= loop.end) upTo(pos, pos + ahead, 0);
  else {
    upTo(pos, loop.end, 0);
    upTo(loop.start, loop.start + (pos + ahead - loop.end), loop.end - pos);
  }
  return out;
}

/** Clicks on the player's beats while `on`. */
export function useMetronome(on: boolean, bpm: number, player: LivePlayer): void {
  useEffect(() => {
    if (!on) return;
    const ctx = player.audioContext();
    const spb = 60 / bpm;
    const scheduled = new Set<number>();
    const id = window.setInterval(() => {
      const st = player.getState();
      if (st.status !== 'playing') return;
      const loop = st.looping ? st.loopRange : undefined;
      for (const b of beatsAhead(player.renderPosition(), AHEAD_SEC, spb, loop)) {
        const at = ctx.currentTime + b.inSec;
        const key = Math.round(at * 200);
        if (scheduled.has(key)) continue;
        scheduled.add(key);
        click(ctx, at, b.beat % BEATS_PER_BAR === 0);
      }
      if (scheduled.size > 512) scheduled.clear();
    }, 25);
    return () => window.clearInterval(id);
  }, [on, bpm, player]);
}
