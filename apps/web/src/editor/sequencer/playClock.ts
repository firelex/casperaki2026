// One clock for everything that follows the detail window's player (owner 2026-11-29: the notes did not turn red in
// the score while the hand played on): the position the player last gave, run on at the tempo between its updates,
// every animation frame. The score, the keys and the hand all read it, so they move together.

import { useEffect, useRef, useState } from 'react';

/** The beat at `now` (ms): the last position given, run on at `bpm`; undefined when stopped. */
export function clockBeat(last: { beat: number; at: number } | undefined, now: number, bpm: number): number | undefined {
  return last === undefined ? undefined : last.beat + ((now - last.at) / 60_000) * bpm;
}

/** How far the player's position may be from the clock before the clock starts again from it (beats): closer, the
 *  clock keeps its course (owner 2026-11-29: the highlight "flickers" when the clock stepped back to every update). */
export const RESYNC_BEATS = 0.15;

/** Where the clock runs from after the player gives `beat` at `now`: unchanged while the clock is close to it, else from
 *  it (a loop back, a seek, the start). */
export function anchorFor(last: { beat: number; at: number } | undefined, beat: number, now: number, bpm: number): { beat: number; at: number } {
  if (last !== undefined && Math.abs(clockBeat(last, now, bpm)! - beat) <= RESYNC_BEATS) return last;
  return { beat, at: now };
}

/** The player's position (undefined: stopped) as a beat that moves every frame while playing. */
export function usePlayClock(beat: number | undefined, bpm: number): number | undefined {
  const last = useRef<{ beat: number; at: number } | undefined>(undefined);
  const given = useRef<number | undefined>(undefined);
  const [now, setNow] = useState<number | undefined>(undefined);
  // A new position from the player (it changed): the clock starts again from it. The same position given again (the
  // player has not moved it) leaves the clock running.
  if (beat === undefined) last.current = undefined;
  else if (beat !== given.current || last.current === undefined) last.current = anchorFor(last.current, beat, performance.now(), bpm);
  given.current = beat;
  const playing = beat !== undefined;
  useEffect(() => {
    if (!playing) {
      setNow(undefined);
      return;
    }
    let raf = 0;
    const tick = () => {
      setNow(performance.now());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  return now === undefined ? beat : clockBeat(last.current, now, bpm);
}
