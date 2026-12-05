import type { Song } from '@casperaki/song-schema';
import { defaultBrainClient } from './client';

/** A note of a piano-school exercise: pitch (MIDI), start and length in beats, and the dynamic that starts at it. */
export interface PianoExerciseNote {
  readonly pitch: number;
  readonly start: number;
  readonly length: number;
  readonly dynamic?: 'p' | 'f';
}

/** A drum-school exercise (4/4): the engine's drum notes and when they are hit, in beats from its start. */
export interface DrumExerciseBody {
  readonly bpm: number;
  readonly bars: number;
  readonly hits: readonly { readonly pitch: number; readonly start: number }[];
}

export const schoolsApi = {
  /** An exercise as a one-track song on the concert grand (p and f as note velocity), ready for /api/playback. */
  pianoExercise: (body: { bpm: number; meter: 3 | 4; notes: readonly PianoExerciseNote[] }, signal?: AbortSignal) =>
    defaultBrainClient.post<{ song: Song; pianoName: string }>('/api/schools/piano-exercise', body, { signal }),
  /** A drum exercise as a song with only a Drums track (an acoustic kit), ready for /api/playback. */
  drumExercise: (body: DrumExerciseBody, signal?: AbortSignal) => defaultBrainClient.post<{ song: Song }>('/api/schools/drum-exercise', body, { signal }),
  /** A production lesson's song (a fixed song file the brain keeps), ready for /api/playback. */
  lessonSong: async (id: string, signal: AbortSignal): Promise<Song> =>
    (await defaultBrainClient.get<{ song: Song }>(`/api/schools/production/songs/${encodeURIComponent(id)}`, { signal })).song,
};
