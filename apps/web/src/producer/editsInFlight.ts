// How many brain-written track edits are under way (the editor's edit bar shows one: useTrackEdits busy). The edit bar's
// state lives in the timeline; the producer bridge reads it here to say whether the song is still settling.

let count = 0;
const listeners = new Set<() => void>();

/** An edit starts; call the returned function when it ends. */
export function holdEdit(): () => void {
  count += 1;
  for (const l of listeners) l();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    count -= 1;
    for (const l of listeners) l();
  };
}

export function editsInFlight(): number {
  return count;
}

export function subscribeEditsInFlight(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
