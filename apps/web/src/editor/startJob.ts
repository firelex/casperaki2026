// Starting a background job on the saved song (docs/superpowers/specs/2026-12-06-assistant-starts-jobs-design.md):
// the editor's buttons and the Studio assistant start jobs through this one path. Unsaved edits are saved first
// (editor/singing.ts startOnSaved), with the autosave held until the job has started.

import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Song } from '@casperaki/song-schema';

import { tasksApi, tasksQueryKey, type JobRequest } from '../api/tasks';
import { useSaver } from '../state/autosave';
import { startOnSaved } from './singing';

/** Runs `start` on the saved song: the editor as it is now (a save in flight is waited for; the ids as the saver knows
 *  them). */
export function useStartOnSaved(): <T>(start: (songId: string, song: Song) => Promise<T>) => Promise<T> {
  const { saver } = useSaver();
  return useCallback(
    <T,>(start: (songId: string, song: Song) => Promise<T>): Promise<T> =>
      saver.hold((save) => {
        const now = saver.current();
        if (!now) throw new Error('No song is open.');
        return startOnSaved({ dirty: saver.unsaved(), songId: saver.versionOf(now.songId), song: now.working, save: () => save(), start });
      }),
    [saver],
  );
}

/** Starts a job on the saved song and refreshes the Tasks menu. */
export function useStartJob(): (job: JobRequest) => Promise<void> {
  const onSaved = useStartOnSaved();
  const queryClient = useQueryClient();
  return useCallback(
    async (job: JobRequest) => {
      await onSaved((songId, song) => tasksApi.startRequest(songId, song, job));
      await queryClient.invalidateQueries({ queryKey: tasksQueryKey });
    },
    [onSaved, queryClient],
  );
}
