// The concert grand's samples for the browser piano (pianoVoice.ts): the playback payload of a short piano-school song.

import { playbackApi, type PlaybackPayload } from '../../api/playback'
import { schoolsApi } from '../../api/schools'

/** The payload of a one-bar piano song: it carries every sampled key of the concert grand. */
export async function pianoPayload(signal: AbortSignal): Promise<PlaybackPayload> {
  const out = await schoolsApi.pianoExercise({ bpm: 72, meter: 4, notes: [{ pitch: 60, start: 0, length: 1 }] }, signal)
  return playbackApi.forSong(out.song, signal)
}
