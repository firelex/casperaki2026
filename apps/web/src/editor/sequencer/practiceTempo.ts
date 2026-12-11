// The practice tempo while the detail player plays (the editor's Learn view and the piano school): a new tempo is a new
// render, swapped in while playing. Until the swap is done the audio heard is still the old tempo's, so the clock, the
// click and the loop follow the tempo of the audio loaded, not the slider. The swap goes on at the same place in the
// music: the player scales the position and the loop by old tempo / new tempo as it swaps (LivePlayer.play's
// timeScale), the old tempo being that of the audio heard (a slider dragged overtakes the swaps not yet done, which
// never play). A tempo changed while the first Play still loads is swapped in once that load plays.

import { useEffect, useRef } from 'react';

import type { LivePlayer, LiveStatus } from '../../audio/livePlayer';
import { useLiveState } from '../../audio/useLivePlayer';

/** The tempo of each render (by its audio key), and the swap in flight. */
export class PracticeTempoBook {
  private readonly bpms = new Map<string, number>();
  private pending: { key: string; token: number } | undefined;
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

  /** A swap from the audio playing (`loadedKey`) to `playKey` starts: its time scale (old tempo / new tempo: the player
   *  maps the position and the loop with it on the swap); `reload`: it is the render already loaded (back to it while
   *  another was loading), which must be built again to overtake that load. */
  startSwap(playKey: string, loadedKey: string): { token: number; reload: boolean; timeScale: number } {
    const to = this.bpmOf(playKey);
    const from = this.bpmOf(loadedKey);
    this.pending = { key: playKey, token: ++this.tokens };
    return { token: this.tokens, reload: playKey === loadedKey, timeScale: from / to };
  }

  /** The player plays `loadedKey`: a swap on its way to it is over (done, or overtaken by a Play of it). */
  settle(loadedKey: string | undefined): void {
    if (this.pending && this.pending.key === loadedKey) this.pending = undefined;
  }

  /** The swap `token` finished (its play() resolved): no longer on its way, unless a newer swap overtook it. */
  finishSwap(token: number): void {
    if (this.pending?.token === token) this.pending = undefined;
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
    book.settle(s.key);
    if (!book.needsSwap(s.status, s.key, playKey)) return;
    const { token, reload, timeScale } = book.startSwap(playKey, s.key!);
    // The player maps the position and the loop on the swap itself (timeScale); nothing to seek afterwards. The swap
    // keeps the mastering playing (owner 2026-12-11: an edit while it plays should not jump in loudness while the new
    // version is measured again); the next Play from stopped measures it afresh.
    void player.play(playKey, playFetch, { seamless: true, keepMastering: true, timeScale, ...(reload ? { reload: true } : {}) }).then(() => book.finishSwap(token));
  }, [player, playKey, playFetch, ours, st.key, st.status, book]);
  return st.status === 'playing' && ours ? book.bpmOf(st.key!) : bpm;
}
