import { lanesOfTrackArtifact, type Song } from '@casperaki/song-schema';

/** The song's mixer lanes: its instruments, the lanes of its clips' tracks (uploads, AI layers, sung takes, with a
 *  vocal's " wet" lane and the wetter chorus's lifted wet lanes: song-schema vocal-lanes.ts), plus the shared
 *  transitions lane. A Pro-mode change for any other lane does not apply to the song (pruneMixOverrides). */
export function songLaneNames(song: Song): string[] {
  const clipTracks = song.aiArtifacts.flatMap((a) => lanesOfTrackArtifact(song, a));
  return [...new Set([...song.instrumentDefinitions.map((d) => d.name), ...clipTracks, 'Sample Transitions FX'])];
}
