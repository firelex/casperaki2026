import type { Song } from '@casperaki/song-schema';
import { defaultBrainClient } from './client';

/** A note of a piano-school exercise: pitch (MIDI), start and length in beats, and the dynamic that starts at it. */
export interface PianoExerciseNote {
  readonly pitch: number;
  readonly start: number;
  readonly length: number;
  readonly dynamic?: 'p' | 'f';
}

export const schoolsApi = {
  /** An exercise as a one-track song on the concert grand (p and f as note velocity), ready for /api/playback. */
  pianoExercise: (body: { bpm: number; meter: 3 | 4; notes: readonly PianoExerciseNote[] }, signal?: AbortSignal) =>
    defaultBrainClient.post<{ song: Song; pianoName: string }>('/api/schools/piano-exercise', body, { signal }),
};
