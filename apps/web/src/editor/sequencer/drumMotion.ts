// The sticks over the 3D kit (Learn for drums): each hand's hits in the bar the preview loops, and where its stick is
// at a beat: down on a piece at its hit, swinging up and over to the next one, highest halfway. Pure: the three.js
// scene (drumKitScene.ts) draws it.

import type { DrumPiece } from './drumNotation';

export interface StickHit {
  readonly beat: number;
  readonly piece: DrumPiece;
}

export interface StickState {
  /** The piece it last hit and the one it hits next. */
  readonly from: DrumPiece;
  readonly to: DrumPiece;
  /** How far along from the one hit to the next (0..1). */
  readonly u: number;
  /** How high the stick is (0 down on the piece .. 1 highest). */
  readonly lift: number;
}

/** Where a hand's stick is at `beat`, its hits looping every `loopBeats`; undefined for a hand with no hits. */
export function stickAt(hits: readonly StickHit[], beat: number, loopBeats: number): StickState | undefined {
  if (hits.length === 0) return undefined;
  const b = ((beat % loopBeats) + loopBeats) % loopBeats;
  const sorted = [...hits].sort((x, y) => x.beat - y.beat);
  let prev: StickHit | undefined;
  for (const h of sorted) if (h.beat <= b + 1e-9) prev = h;
  const prevBeat = prev ? prev.beat : sorted[sorted.length - 1]!.beat - loopBeats;
  const from = prev ?? sorted[sorted.length - 1]!;
  const next = sorted.find((h) => h.beat > b + 1e-9);
  const nextBeat = next ? next.beat : sorted[0]!.beat + loopBeats;
  const to = next ?? sorted[0]!;
  const u = nextBeat > prevBeat ? (b - prevBeat) / (nextBeat - prevBeat) : 0;
  return { from: from.piece, to: to.piece, u, lift: Math.sin(Math.PI * u) };
}
