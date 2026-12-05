// The live casting's warm-up (docs/superpowers/plans/2026-12-05-realtime-casting-1-live-player.md, Task 5): moments
// drawn once before Play. Each set shown or hidden changes the scene's lights, and three.js compiles every shader again
// for each new arrangement of lights (seconds, on WSL's D3D12 even more): drawing every segment's start and end once
// before Play pays that while loading instead of freezing the show.

/** Between warm-up moments inside a long segment (other shots, other people in view). */
export const WARM_EVERY = 15;

/** Half a second into and before the end of every segment, and every WARM_EVERY seconds: in order, within the show. */
export function warmUpTimes(segments: readonly { readonly startSeconds: number; readonly endSeconds: number }[], durationSeconds: number): number[] {
  const times = new Set<number>();
  const inShow = (t: number) => Math.min(Math.max(0, t), durationSeconds);
  for (const s of segments) {
    times.add(inShow(s.startSeconds + 0.5));
    times.add(inShow(s.endSeconds - 0.5));
  }
  for (let t = WARM_EVERY; t < durationSeconds; t += WARM_EVERY) times.add(t);
  return [...times].sort((a, b) => a - b);
}
