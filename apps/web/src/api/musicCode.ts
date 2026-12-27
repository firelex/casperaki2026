/**
 * Brain `music-code` API (apps/brain/src/routes/musicCode.ts): songs made from music programs.
 *
 *   GET  /api/music-code/sounds   the studio's sounds a program can name
 *   POST /api/music-code/songs    the notes a program made, as a new song (saved as a project)
 */
import type { MusicPiece, StudioSounds } from '@casperaki/song-script';

import { BrainClient, defaultBrainClient } from './client';
import type { GeneratedSong } from './songs';

export interface MakeSongRequest {
  readonly piece: MusicPiece;
  /** The song's style (a genre key): its mix, and its drum kit when the program names none. */
  readonly style: string;
  readonly key: string;
  /** The program, kept in the song so it can be made again. */
  readonly code: string;
}

/** What the song holds of the program, and what it could not keep. */
export interface MusicSongReport {
  readonly kept: readonly string[];
  readonly lost: readonly string[];
}

export type MadeSong = GeneratedSong & { readonly report: MusicSongReport };

export class MusicCodeApi {
  constructor(private readonly client: BrainClient = defaultBrainClient) {}

  sounds(signal?: AbortSignal): Promise<StudioSounds> {
    return this.client.get<StudioSounds>('/api/music-code/sounds', { signal });
  }

  makeSong(body: MakeSongRequest, signal?: AbortSignal): Promise<MadeSong> {
    return this.client.post<MadeSong>('/api/music-code/songs', body, { signal });
  }
}

export const musicCodeApi = new MusicCodeApi();

export const musicCodeQueryKeys = {
  sounds: ['music-code', 'sounds'] as const,
};
