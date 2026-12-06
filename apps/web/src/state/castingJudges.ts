// The brain's castingJudges events (apps/brain/src/events.ts): a casting's judges' part is made, or failed, by song. The
// live player fetches the judges' part (liveCastingJudges) when one arrives for its song. Not stored: a page opened
// later fetches it once on load.
import { useSyncExternalStore } from 'react';

export interface CastingJudgesEvent {
  readonly songId: string;
  readonly state: 'ready' | 'failed';
}

/** The latest event per song, with a count that changes on every event (the same state twice is still news). */
export interface CastingJudgesNews extends CastingJudgesEvent {
  readonly seq: number;
}

const news = new Map<string, CastingJudgesNews>();
const listeners = new Set<() => void>();
let seq = 0;

export function putCastingJudges(e: CastingJudgesEvent): void {
  seq += 1;
  news.set(e.songId, { songId: e.songId, state: e.state, seq });
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The latest castingJudges event for the song, undefined until one arrives. */
export function useCastingJudges(songId: string): CastingJudgesNews | undefined {
  const snapshot = () => news.get(songId);
  // The same snapshot on the server (a page drawn to markup in tests): no event has arrived there.
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
