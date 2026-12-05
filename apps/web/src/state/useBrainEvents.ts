import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { songsQueryKeys } from '../api/songs';
import { tasksQueryKey } from '../api/tasks';
import { putLyricsDraft, type LyricsDraft } from './lyricsDrafts';

/** Listens for the brain's events (/api/events, apps/brain/src/events.ts) while signed in: a song's artwork was drawn
 *  (or drawing it failed), so the project list refreshes; a background task changed, so the task list refreshes; a
 *  Write lyrics task wrote more words (lyricsDrafts). */
export function useBrainEvents(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const stream = new EventSource('/api/events', { withCredentials: true });
    stream.addEventListener('artwork', () => void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list }));
    stream.addEventListener('task', () => void queryClient.invalidateQueries({ queryKey: tasksQueryKey }));
    // a Write lyrics task's words as they are written (the Lyrics window shows them coming in)
    stream.addEventListener('lyricsDraft', (e) => putLyricsDraft(JSON.parse((e as MessageEvent<string>).data) as LyricsDraft));
    return () => stream.close();
  }, [queryClient]);
}
