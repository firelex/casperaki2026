import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { renderInFlight, songsApi, songsQueryKeys, type RenderInfo } from '../api/songs';
import { useSaver } from './autosave';
import type { SavedVersion } from './saver';

/**
 * Save the editor's working copy to the brain now (the Save button, Export, the assistant), through the page's saver
 * (state/autosave.tsx): it waits for an autosave in flight, and sends nothing when nothing is unsaved.
 *
 * Songs are content-addressed, so a saved edit comes back under a new id: the saved song becomes the active song (not
 * dirty, its undo history kept), the caches are primed, and the URL moves to the new id on the same editor tab.
 */
export function useSaveSong() {
  const { saver } = useSaver();
  return useMutation<SavedVersion, Error, void>({ mutationFn: () => saver.saveNow() });
}

/** Render status of a song, polling every 2 s while a render is in flight. */
export function useRenderStatus(songId: string | undefined) {
  return useQuery<RenderInfo>({
    queryKey: songsQueryKeys.render(songId ?? ''),
    queryFn: ({ signal }) => songsApi.renderStatus(songId as string, signal),
    enabled: Boolean(songId),
    refetchInterval: (q) => (renderInFlight(q.state.data) ? 2000 : false),
  });
}

/** Queue a server-side render of the song (saved state, not unsaved edits). */
export function useStartRender() {
  const queryClient = useQueryClient();
  return useMutation<RenderInfo, Error, string>({
    mutationFn: (songId) => songsApi.render(songId),
    onSuccess: (info, songId) => {
      queryClient.setQueryData(songsQueryKeys.render(songId), info);
      void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list });
    },
  });
}
