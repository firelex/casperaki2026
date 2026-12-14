import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { Song } from '@casperaki/song-schema';

import { tracksApi, type TrackEdit } from '../../api/tracks';
import { holdEdit } from '../../producer/editsInFlight';
import { useSaver } from '../../state/autosave';
import { applyCommand, initEditState } from '../../state/song-edit';
import { useSession } from '../../state/session';

/**
 * Track edits in the sequencer. Sound changes, new patterns and new tracks
 * are written by the brain's generator (it returns the whole song); removing
 * a track is a local edit. All of them are undoable edits of the working song.
 */
/**
 * The work of runAndSave, once the saver gives it its turn: `ops` made on the editor's working copy as it is now
 * (`now`), the result checked by the editor's own reducer (what it refuses is neither applied nor saved: the error is
 * thrown), applied as one edit, then saved. `withOtherEdits`: the working copy had unsaved edits, saved with it.
 */
export async function editAndSave(o: {
  now: { readonly working: Song } | undefined;
  withOtherEdits: boolean;
  ops: readonly TrackEdit[];
  label: string;
  edit(song: Song, op: TrackEdit): Promise<Song>;
  apply(song: Song): void;
  save(song: Song): Promise<unknown>;
}): Promise<{ withOtherEdits: boolean }> {
  if (!o.now) throw new Error('No song is open.');
  let song = o.now.working;
  for (const op of o.ops) song = await o.edit(song, op);
  const checked = applyCommand(initEditState(o.now.working), { kind: 'replaceSong', song });
  if (checked.lastError !== undefined) throw new Error(`${o.label}: the editor refused the edit: ${checked.lastError}`);
  o.apply(song);
  await o.save(song);
  return { withOtherEdits: o.withOtherEdits };
}

export function useTrackEdits(songKey: string | undefined) {
  const { viewSong, applyEdit } = useSession();
  const { saver } = useSaver();
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  // The producer bridge reads whether an edit is under way (producer/bridge.ts settling).
  useEffect(() => (busy !== undefined ? holdEdit() : undefined), [busy]);

  const options = useQuery({
    queryKey: ['track-options', songKey],
    queryFn: ({ signal }) => {
      if (!viewSong) throw new Error('No song is open.');
      return tracksApi.options(viewSong, signal);
    },
    enabled: Boolean(viewSong && songKey),
    staleTime: Infinity,
  });

  // The working song an edit goes on: the one rendered, or the one the last edit made when the page has not rendered it
  // yet (MIDI step entry sends its edits one after another, each the moment the one before has come back).
  const latest = useRef(viewSong);
  latest.current = viewSong;

  /** One brain-written edit of the working song, as one undoable edit; the brain's answer (Refit lyrics reads its
   *  `dropped` and `spare`). Its error goes to the caller. */
  const run = useCallback(
    async (op: TrackEdit, label: string, songId?: string) => {
      const song = latest.current;
      if (!song) throw new Error('No song is open.');
      setBusy(label);
      setError(undefined);
      try {
        const answer = await tracksApi.edit(song, op, undefined, songId);
        latest.current = answer.song;
        applyEdit({ kind: 'replaceSong', song: answer.song });
        return answer;
      } finally {
        setBusy(undefined);
      }
    },
    [applyEdit],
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
   * undoable edit of the working song, then the song saved as a new version, all on their own (saver.hold: after every
   * save asked for before, on the editor as it is then, and no task's result goes in meanwhile). Other unsaved edits
   * go along (`withOtherEdits`: there were some). An edit the editor refuses is not saved: its error is thrown. The
   * edit stays in the working copy when the save fails (leaving the page warns); every error goes to the caller.
   */
  const runAndSave = useCallback(
    (ops: readonly TrackEdit[], label: string): Promise<{ withOtherEdits: boolean }> => {
      if (ops.length === 0) throw new Error(`${label}: no edits to make`);
      setBusy(label);
      setError(undefined);
      return saver
        .hold((save) =>
          editAndSave({
            now: saver.current(),
            withOtherEdits: saver.unsaved(),
            ops,
            label,
            edit: async (song, op) => (await tracksApi.edit(song, op)).song,
            apply: (song) => applyEdit({ kind: 'replaceSong', song }),
            save,
          }),
        )
        .finally(() => setBusy(undefined));
    },
    [applyEdit, saver],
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
