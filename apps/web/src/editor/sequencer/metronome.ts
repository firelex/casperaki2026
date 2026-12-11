// Learn's click (owner 2026-11-29: "we should have a click/metronome optional"): a click on every beat of the player's
// own audio clock (an accent on each bar's first beat), scheduled a little ahead, following the loop back to its start.
// The piano school uses it too, in 3/4 or 4/4.

import { useEffect } from 'react';

import type { LivePlayer } from '../../audio/livePlayer';
import { click } from '../../audio/recorder';

const AHEAD_SEC = 0.15;

/** The beats (beat numbers from the song's start) that fall within the next `ahead` seconds from `pos` (song
 *  seconds), a loop running from `loop.start` to `loop.end` wrapping round; each with how far from now it is and whether
 *  it starts a bar of `meter` beats. */
export function beatsAhead(
  pos: number,
  ahead: number,
  secPerBeat: number,
  loop: { start: number; end: number } | undefined,
  meter: 3 | 4,
): { beat: number; inSec: number; accent: boolean }[] {
  if (meter !== 3 && meter !== 4) throw new Error(`beatsAhead: meter ${String(meter)} is not 3 or 4`);
  const out: { beat: number; inSec: number; accent: boolean }[] = [];
  const upTo = (from: number, to: number, offset: number) => {
    for (let k = Math.ceil(from / secPerBeat - 1e-9); k * secPerBeat < to - 1e-9; k++) {
      const beat = k + 0; // (+0: no -0 from Math.ceil of a hair below 0)
      out.push({ beat, inSec: offset + k * secPerBeat - from, accent: beat % meter === 0 });
    }
  };
  if (!loop || pos + ahead <= loop.end) upTo(pos, pos + ahead, 0);
  else {
    upTo(pos, loop.end, 0);
    upTo(loop.start, loop.start + (pos + ahead - loop.end), loop.end - pos);
  }
  return out;
}

/** One bar of clicks before a take (recording the lead from a MIDI keyboard, spec 2026-12-11): a click on each beat
 *  from context time `start`, the first accented. The take starts where the bar ends. */
export function countInClicks(start: number, secPerBeat: number, meter: 3 | 4): { at: number; accent: boolean }[] {
  if (meter !== 3 && meter !== 4) throw new Error(`countInClicks: meter ${String(meter)} is not 3 or 4`);
  if (!(secPerBeat > 0)) throw new Error(`countInClicks: ${secPerBeat} seconds a beat is not a tempo`);
  return Array.from({ length: meter }, (_, k) => ({ at: start + k * secPerBeat, accent: k === 0 }));
}

/** Clicks on the player's beats while it plays and `click` is on. */
export function useMetronome({ click: on, meter, bpm, player }: { click: boolean; meter: 3 | 4; bpm: number; player: LivePlayer }): void {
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
      for (const b of beatsAhead(player.renderPosition(), AHEAD_SEC - startsIn, spb, loop, meter)) {
        const at = ctx.currentTime + startsIn + b.inSec;
        const key = Math.round(at * 200);
        if (scheduled.has(key)) continue;
        scheduled.add(key);
        click(ctx, at, b.accent);
      }
      if (scheduled.size > 512) scheduled.clear();
    }, 25);
    return () => window.clearInterval(id);
  }, [on, meter, bpm, player]);
}
