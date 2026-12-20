import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import { fnv1a } from '../audio/useLiveTransport';
import { useSession } from '../state/session';
import { staleTakes } from './singing';
import { buildSequencerModel } from './sequencerModel';
import { TimelineBody } from './TimelineBody';

/**
 * The arrangement as a timeline: one row per track, one clip per section it plays in (TimelineBody). Without an open
 * song it says so. The timeline itself is a component of its own, rendered only while a song is open, so that closing
 * a song does not change the number of hooks a render runs (React's rules of hooks).
 */
export function TimelineView() {
  const { viewSong } = useSession();
  // Sung takes whose section changed since they were sung are drawn greyed.
  const stale = useQuery({
    queryKey: ['stale-takes', viewSong ? fnv1a(JSON.stringify(viewSong)) : undefined],
    queryFn: () => staleTakes(viewSong!),
    enabled: Boolean(viewSong && viewSong.aiArtifacts.length > 0),
  });
  const model = useMemo(() => (viewSong ? buildSequencerModel(viewSong, stale.data) : undefined), [viewSong, stale.data]);
  if (!viewSong || !model) {
    return <div className="flex h-full items-center justify-center text-[15px] text-muted">No song loaded.</div>;
  }
  return <TimelineBody viewSong={viewSong} model={model} stale={stale} />;
}
