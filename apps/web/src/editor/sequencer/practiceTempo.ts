// The practice tempo while the detail player plays (the editor's Learn view and the piano school): a new tempo is a new
// render, swapped in while playing. Until the swap is done the audio heard is still the old tempo's, so the clock, the
// click and the loop follow the tempo of the audio loaded, not the slider. After the swap the music goes on from the
// same place: the player keeps the song second it was at, so the position is scaled by old tempo / new tempo. A swap
// overtaken by a newer one (a slider dragged) does nothing when it finishes; a tempo changed while the first Play still
// loads is swapped in once that load plays.

import { useEffect, useRef } from 'react';

import type { LivePlayer, LiveStatus } from '../../audio/livePlayer';
import { useLiveState } from '../../audio/useLivePlayer';

/** Where to seek after a swap: the same place in the music, from a position in the old tempo's seconds. */
export function seekAfterSwap(renderPosition: number, loadedBpm: number, newBpm: number): number {
  if (!(loadedBpm > 0) || !(newBpm > 0)) throw new Error(`seekAfterSwap: tempos must be positive (got ${loadedBpm} and ${newBpm})`);
  return (renderPosition * loadedBpm) / newBpm;
}

/** The tempo of each render (by its audio key), and the swap in flight. */
export class PracticeTempoBook {
  private readonly bpms = new Map<string, number>();
  private pending: { key: string; token: number; fromBpm: number } | undefined;
  private tokens = 0;

  /** `key` is the render of the tempo `bpm`. */
  remember(key: string, bpm: number): void {
    const had = this.bpms.get(key);
    if (had !== undefined && had !== bpm) throw new Error(`PracticeTempoBook: ${key} was ${had} BPM, now ${bpm} BPM`);
    this.bpms.set(key, bpm);
  }

  /** Whether this book made `key` (a render of one of its tempos). */
  knows(key: string): boolean {
    return this.bpms.has(key);
  }

  /** The tempo of a render; one never remembered is an error. */
  bpmOf(key: string): number {
    const bpm = this.bpms.get(key);
    if (bpm === undefined) throw new Error(`PracticeTempoBook: no tempo known for ${key}`);
    return bpm;
  }

  /** Whether the player, playing `loadedKey`, must be swapped to `playKey` (none already on its way there). */
  needsSwap(status: LiveStatus, loadedKey: string | undefined, playKey: string): boolean {
    if (status !== 'playing' || loadedKey === undefined) return false;
    return this.pending ? this.pending.key !== playKey : loadedKey !== playKey;
  }

  /** A swap from the audio playing (`loadedKey`) to `playKey` starts; `reload`: it is the render already loaded (back to
   *  it while another was loading), which must be built again to overtake that load. */
  startSwap(playKey: string, loadedKey: string): { token: number; reload: boolean } {
    this.bpmOf(playKey);
    this.pending = { key: playKey, token: ++this.tokens, fromBpm: this.bpmOf(loadedKey) };
    return { token: this.tokens, reload: playKey === loadedKey };
  }

  /** The swap `token` is done, the player at `renderPosition` (old seconds): where to seek and the factor for the loop;
   *  undefined when a newer swap overtook it. */
  finishSwap(token: number, renderPosition: number): { seekTo: number; factor: number } | undefined {
    const p = this.pending;
    if (!p || p.token !== token) return undefined;
    this.pending = undefined;
    const to = this.bpmOf(p.key);
    return { seekTo: seekAfterSwap(renderPosition, p.fromBpm, to), factor: p.fromBpm / to };
  }
}

/**
 * Keeps the player on the render of the current tempo (`playKey`, the tempo `bpm`) while it plays one it `owns`, and
 * returns the tempo of the audio playing (the requested one while not playing): what the clock, the click and the loop
 * go by.
 */
export function usePracticeTempo({
  player,
  playKey,
  playFetch,
  bpm,
  owns,
}: {
  player: LivePlayer;
  playKey: string | undefined;
  playFetch: Parameters<LivePlayer['play']>[1];
  bpm: number;
  owns: (key: string) => boolean;
}): number {
  const book = useRef(new PracticeTempoBook()).current;
  if (playKey !== undefined) book.remember(playKey, bpm);
  const st = useLiveState(player);
  // Only renders this hook asked for: a render left playing from before it mounted (the editor opened again while the
  // detail player played on) is not swapped, and its tempo is not known here.
  const ours = st.key !== undefined && owns(st.key) && book.knows(st.key);
  useEffect(() => {
    if (playKey === undefined || !ours) return;
    const s = player.getState();
    if (!book.needsSwap(s.status, s.key, playKey)) return;
    const { token, reload } = book.startSwap(playKey, s.key!);
    void player.play(playKey, playFetch, { seamless: true, ...(reload ? { reload: true } : {}) }).then(() => {
      const done = book.finishSwap(token, player.renderPosition());
      if (!done || player.getState().key !== playKey) return;
      const loop = player.getState().loopRange;
      // The place in the music first (inside the new loop), then the loop in the new tempo's seconds.
      player.seek(done.seekTo);
      if (loop && done.factor !== 1) player.setLoopRange({ start: loop.start * done.factor, end: loop.end * done.factor });
    });
  }, [player, playKey, playFetch, ours, st.key, st.status, book]);
  return st.status === 'playing' && ours ? book.bpmOf(st.key!) : bpm;
}
