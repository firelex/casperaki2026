// A Write lyrics task's words as they are written (the brain's lyricsDraft events, apps/brain/src/events.ts; owner
// 2026-12-05), by task: the latest answer of each running task. Not stored: the finished words come with the task.
import { useSyncExternalStore } from 'react';

export interface LyricsDraft {
  readonly taskId: string;
  /** 1: the first draft; later: the writer fixing lines the checks refused. */
  readonly round: number;
  readonly sections: readonly { readonly name: string; readonly lines: readonly string[]; readonly writing?: string }[];
  /** The end of the model's reasoning so far in this answer (owner 2026-12-11: shown so the writer does not look
   *  frozen while it thinks). */
  readonly thinking?: string;
}

const drafts = new Map<string, LyricsDraft>();
const listeners = new Set<() => void>();

export function putLyricsDraft(d: LyricsDraft): void {
  drafts.set(d.taskId, d);
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The latest draft of the task, undefined until its first words arrive. */
export function useLyricsDraft(taskId: string | undefined): LyricsDraft | undefined {
  return useSyncExternalStore(subscribe, () => (taskId === undefined ? undefined : drafts.get(taskId)));
}
