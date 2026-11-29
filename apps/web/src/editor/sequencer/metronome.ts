// Learn's click (owner 2026-11-29: "we should have a click/metronome optional"): a click on every beat of the player's
// own audio clock (an accent on each bar's first beat), scheduled a little ahead, following the loop back to its start.
// The piano school also counts in: its songs start with one silent bar, and that bar is clicked (whether the click is
// on or not), so the count-in is on the player's own clock, exactly one bar before the music.

import { useEffect } from 'react';

import type { LivePlayer } from '../../audio/livePlayer';
import { click } from '../../audio/recorder';

const AHEAD_SEC = 0.15;

/** How the beats fall: `meter` beats a bar (the accent on each bar's first); `countIn`: the song's first bar is the
 *  count-in, so song second 0 is beat −meter and the music's first beat is beat 0. */
export interface BeatGrid {
  readonly meter: 3 | 4;
  readonly countIn: boolean;
}

/** The beats (beat numbers, the music's first beat 0) that fall within the next `ahead` seconds from `pos` (song
 *  seconds), a loop running from `loop.start` to `loop.end` wrapping round; each with how far from now it is and whether
 *  it starts a bar. */
export function beatsAhead(
  pos: number,
  ahead: number,
  secPerBeat: number,
  loop: { start: number; end: number } | undefined,
  grid: BeatGrid,
): { beat: number; inSec: number; accent: boolean }[] {
  if (grid.meter !== 3 && grid.meter !== 4) throw new Error(`beatsAhead: meter ${String(grid.meter)} is not 3 or 4`);
  const shift = grid.countIn ? grid.meter : 0;
  const out: { beat: number; inSec: number; accent: boolean }[] = [];
  const upTo = (from: number, to: number, offset: number) => {
    for (let k = Math.ceil(from / secPerBeat - 1e-9); k * secPerBeat < to - 1e-9; k++) {
      const beat = k - shift + 0; // (+0: no -0 from Math.ceil of a hair below 0)
      out.push({ beat, inSec: offset + k * secPerBeat - from, accent: ((beat % grid.meter) + grid.meter) % grid.meter === 0 });
    }
  };
  if (!loop || pos + ahead <= loop.end) upTo(pos, pos + ahead, 0);
  else {
    upTo(pos, loop.end, 0);
    upTo(loop.start, loop.start + (pos + ahead - loop.end), loop.end - pos);
  }
  return out;
}

/** Clicks on the player's beats while it plays: every beat while `click` is on; with `countIn`, the count-in bar's
 *  beats (before beat 0) always. */
export function useMetronome({ click: on, countIn, meter, bpm, player }: { click: boolean; countIn: boolean; meter: 3 | 4; bpm: number; player: LivePlayer }): void {
  useEffect(() => {
    if (!on && !countIn) return;
    const ctx = player.audioContext();
    const spb = 60 / bpm;
    const scheduled = new Set<number>();
    const id = window.setInterval(() => {
      const st = player.getState();
      if (st.status !== 'playing') return;
      const loop = st.looping ? st.loopRange : undefined;
      for (const b of beatsAhead(player.renderPosition(), AHEAD_SEC, spb, loop, { meter, countIn })) {
        if (b.beat >= 0 && !on) continue;
        const at = ctx.currentTime + b.inSec;
        const key = Math.round(at * 200);
        if (scheduled.has(key)) continue;
        scheduled.add(key);
        click(ctx, at, b.accent);
      }
      if (scheduled.size > 512) scheduled.clear();
    }, 25);
    return () => window.clearInterval(id);
  }, [on, countIn, meter, bpm, player]);
}
