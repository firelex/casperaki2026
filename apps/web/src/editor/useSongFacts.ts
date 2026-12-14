import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { isEmptyMixOverrides, withVocalTrackLanes } from '@casperaki/song-schema/schemas';

import { livePlayer, type MixConfigJson, type ResolvedMix } from '../audio/livePlayer';
import { resolveEngineEvents } from '../audio/resolveNotes';
import { useProMix } from '../audio/proMix';
import { useLiveTransport } from '../audio/useLiveTransport';
import { useSession } from '../state/session';
import type { SongFacts } from '../producer/bridge';
import { mixSnapshot } from './mixSnapshot';
import { buildSequencerModel } from './sequencerModel';
import { levelsBySection, partsOf, type TrackPart } from './songFacts';

/**
 * What the song assistant is told of the open song (sent with every message, and read by the producer bridge): the
 * song, how it is mixed, the levels the timeline measured and the notes the engine plays. The mix and the notes are
 * read from the engine a moment after editing stops, as the timeline's level measurement does.
 *
 * `facts` is exactly what the assistant sends as its extra body; `resolved` (the engine's mix and standard rack
 * chains) and `model` (the sequencer's view of the song) are what the assistant's own tools also need.
 */
export function useSongFacts(songId: string) {
  const { viewSong } = useSession();
  // The assistant always reads the mix; it can change it in Pro mode only.
  const pro = useProMix();
  const [resolved, setResolved] = useState<{ mix: ResolvedMix; standard: MixConfigJson['rackChains'] } | undefined>(undefined);
  const [parts, setParts] = useState<readonly TrackPart[] | undefined>(undefined);
  const [mixError, setMixError] = useState<string | undefined>(undefined);
  const { liveKey, fetchPayload, editorDirty } = useLiveTransport();

  const model = useMemo(() => (viewSong ? buildSequencerModel(viewSong) : undefined), [viewSong]);
  useEffect(() => {
    setResolved(undefined);
    setParts(undefined);
    setMixError(undefined);
    if (!liveKey || !model) return;
    let cancelled = false;
    const read = async () => {
      const [mix, payload] = await Promise.all([livePlayer.mixOf(liveKey, fetchPayload), livePlayer.payloadOf(liveKey, fetchPayload)]);
      const events = await resolveEngineEvents(payload);
      if (cancelled) return;
      setResolved({ mix, standard: payload.standardRackChains });
      setParts(partsOf(events, model.tracks.map((t) => t.name)));
    };
    const t = setTimeout(
      () => read().catch((err: unknown) => !cancelled && setMixError(`The assistant cannot read the mix: ${err instanceof Error ? err.message : String(err)}`)),
      editorDirty ? 1500 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // pro.version: the mix was reset or rerouted (the engine resolved it again).
  }, [pro.version, liveKey, fetchPayload, editorDirty, model]);
  const mix = useMemo(() => (resolved ? mixSnapshot(resolved.mix, pro.mix, resolved.standard) : undefined), [pro.mix, resolved]);
  // The track levels the timeline measured for this version.
  const onMeasured = useCallback((fn: () => void) => livePlayer.onMeasured(fn), []);
  const meters = useSyncExternalStore(onMeasured, () => livePlayer.measured(liveKey));
  const metersProblem = useSyncExternalStore(onMeasured, () => livePlayer.measureProblem(liveKey));
  const levels = useMemo(
    () =>
      meters && model && viewSong
        ? levelsBySection(meters, model.sections, viewSong.bpm, { measured: meters.mix.config.laneOverrides ?? {}, now: withVocalTrackLanes(pro.mix.lanes, viewSong) })
        : undefined,
    [meters, model, viewSong, pro.mix],
  );

  const facts: SongFacts = useMemo(
    () => ({
      songId,
      song: viewSong,
      title: viewSong?.title,
      pro: pro.pro,
      mix,
      levels,
      parts,
      problems: { mix: mixError, levels: metersProblem },
      ...(isEmptyMixOverrides(pro.mix) ? {} : { mixOverrides: pro.mix }),
    }),
    [songId, viewSong, pro.pro, pro.mix, mix, levels, parts, mixError, metersProblem],
  );
  return { facts, resolved, model };
}
