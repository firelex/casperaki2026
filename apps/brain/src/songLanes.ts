import { EDM_SNARE_DRUM_ROLL, wordlessMelodyAsPiano } from '@casperaki/arrangement';
import { lanesOfTrackArtifact, type Song } from '@casperaki/song-schema';

/** The song's mixer lanes: its instruments, the lanes of its clips' tracks (uploads, AI layers, sung takes, with a
 *  vocal's " wet" lane and the wetter chorus's lifted wet lanes: song-schema vocal-lanes.ts), each build roll's own lane,
 *  the stand-in piano while the melody is not all sung (wordlessMelodyAsPiano: its own strip in playback), plus the
 *  shared transitions lane. A Pro-mode change for any other lane does not apply to the song
 *  (pruneMixOverrides). */
export function songLaneNames(song: Song): string[] {
  const clipTracks = song.aiArtifacts.flatMap((a) => lanesOfTrackArtifact(song, a));
  const instruments = wordlessMelodyAsPiano(song).instrumentDefinitions.map((d) => d.name);
  return [...new Set([...instruments, ...clipTracks, ...buildRollLanes(song), 'Sample Transitions FX'])];
}

/** A build roll plays on its own lane, "<transition key>__<section>" (engine-adapter transitions.ts), not on the shared
 *  transitions lane: a key of the roll's tag, or a second one of the type ("<tag>@<bar>", its type the tag). */
function buildRollLanes(song: Song): string[] {
  return Object.entries(song.arrangement).flatMap(([section, s]) =>
    Object.entries((s.transitions ?? {}) as Record<string, { type?: string }>)
      .filter(([key, entry]) => key === EDM_SNARE_DRUM_ROLL || (key.includes('@') && entry.type === EDM_SNARE_DRUM_ROLL))
      .map(([key]) => `${key}__${section}`),
  );
}
