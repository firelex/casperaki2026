import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { tracksApi, type TrackEdit } from '../../api/tracks';
import { useSaver } from '../../state/autosave';
import { useSession } from '../../state/session';

/**
 * Track edits in the sequencer. Sound changes, new patterns and new tracks
 * are written by the brain's generator (it returns the whole song); removing
 * a track is a local edit. All of them are undoable edits of the working song.
 */
export function useTrackEdits(songKey: string | undefined) {
  const { viewSong, applyEdit } = useSession();
  const { saver } = useSaver();
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  const options = useQuery({
    queryKey: ['track-options', songKey],
    queryFn: ({ signal }) => {
      if (!viewSong) throw new Error('No song is open.');
      return tracksApi.options(viewSong, signal);
    },
    enabled: Boolean(viewSong && songKey),
    staleTime: Infinity,
  });

  /** One brain-written edit of the working song, as one undoable edit. Its error goes to the caller. */
  const run = useCallback(
    async (op: TrackEdit, label: string, songId?: string) => {
      if (!viewSong) throw new Error('No song is open.');
      setBusy(label);
      setError(undefined);
      try {
        const { song } = await tracksApi.edit(viewSong, op, undefined, songId);
        applyEdit({ kind: 'replaceSong', song });
      } finally {
        setBusy(undefined);
      }
    },
    [viewSong, applyEdit],
  );

  /** `run` from a menu or a button with no place of its own to show an error: it shows in the edit bar. */
  const runShown = useCallback(
    (op: TrackEdit, label: string, songId?: string): void => {
      run(op, label, songId).catch((err: unknown) => setError(`${label} failed: ${err instanceof Error ? err.message : String(err)}`));
    },
    [run],
  );

  /**
   * Edits that are saved at once (owner 2026-11-29: vocal-fx approvals were lost on reloads): `ops` in order, as one
   * undoable edit of the working song, then the song saved as a new version (with any other unsaved edits:
   * `withOtherEdits`). The edit stays in the working copy when the save fails (the autosave tries again, leaving the
   * page warns); every error goes to the caller.
   */
  const runAndSave = useCallback(
    async (ops: readonly TrackEdit[], label: string): Promise<{ withOtherEdits: boolean }> => {
      if (!viewSong) throw new Error('No song is open.');
      if (ops.length === 0) throw new Error(`${label}: no edits to make`);
      const withOtherEdits = saver.unsaved();
      setBusy(label);
      setError(undefined);
      try {
        let song = viewSong;
        for (const op of ops) song = (await tracksApi.edit(song, op)).song;
        applyEdit({ kind: 'replaceSong', song });
        await saver.saveNow(song);
        return { withOtherEdits };
      } finally {
        setBusy(undefined);
      }
    },
    [viewSong, applyEdit, saver],
  );

  /** Any brain-written change of the song (e.g. a generated section), as one undoable edit. */
  const runSongEdit = useCallback(
    async (label: string, make: (song: NonNullable<typeof viewSong>) => Promise<NonNullable<typeof viewSong>>) => {
      if (!viewSong) throw new Error('No song is open.');
      setBusy(label);
      setError(undefined);
      try {
        applyEdit({ kind: 'replaceSong', song: await make(viewSong) });
      } catch (err) {
        setError(`${label} failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setBusy(undefined);
      }
    },
    [viewSong, applyEdit],
  );

  const removeTrack = useCallback((track: string) => applyEdit({ kind: 'removeTrack', track }), [applyEdit]);

  return { options, run, runShown, runAndSave, runSongEdit, removeTrack, busy, error, clearError: () => setError(undefined) };
}
