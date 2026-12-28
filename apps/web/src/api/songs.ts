/**
 * Brain `songs` API — matches `apps/brain/src/routes/songs.ts`:
 *
 *   GET    /api/songs                    the signed-in user's projects
 *   POST   /api/songs/generate           generate + add to projects
 *   POST   /api/songs/empty              an empty song (no generated tracks) + add to projects
 *   GET    /api/songs/:id                one song (must be the user's)
 *   PUT    /api/songs/:id                save an edit (new content id)
 *   PATCH  /api/songs/:id                rename
 *   DELETE /api/songs/:id                remove from projects
 *   POST   /api/songs/:id/replay         determinism check
 *   POST   /api/songs/:id/render         queue a server-side render
 *   GET    /api/songs/:id/render         render status
 *   GET    /api/songs/:id/render.{mp3,wav}[?download=1]             mastered
 *   GET    /api/songs/:id/render-unmastered.{mp3,wav}[?download=1]  unmastered
 *   GET    /api/songs/:id/render/peaks?bins=
 *   GET    /api/genres                   every genre: its label and the metres its songs can have
 */

import type { MixOverrides, Song } from '@casperaki/song-schema';
import type { StoredTimeSignature, TimeSignature } from '@casperaki/song-schema/time-signature';
import { BrainClient, defaultBrainClient } from './client';
import type { RenderPeaks } from './renders';

export interface GenerateRequest {
  readonly genre: string;
  readonly key: string;
  readonly bpm: number;
  readonly seed: string | number;
  readonly title?: string;
  /** The metre the user picked (one of the genre's); absent: the genre draws it (common time for a genre without metres). */
  readonly timeSignature?: TimeSignature;
  readonly params?: Record<string, unknown>;
  /** The vocal tracks show the melody at once (New song's "Casperaki (backing track and melody)"). */
  readonly melody?: boolean;
}

/** unavailable: the brain makes no server renders (no sample library); RenderInfo.message says why. */
export type RenderState = 'none' | 'unavailable' | 'queued' | 'running' | 'done' | 'failed';

export interface RenderInfo {
  readonly state: RenderState;
  /** Why renders are unavailable (state unavailable). */
  readonly message?: string;
  readonly step?: 'lower' | 'render' | 'master' | 'encode';
  readonly queuePosition?: number;
  readonly error?: string;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  /** Matchering-mastered (the default download and playback file). */
  readonly mp3Url?: string;
  readonly wavUrl?: string;
  /** The raw mix before mastering; absent on renders made before the split. */
  readonly unmasteredMp3Url?: string;
  readonly unmasteredWavUrl?: string;
}

export interface Project {
  /** The version the song is on now. */
  readonly id: string;
  /** The song's own id: its address, the same through every save (owner 2026-12-11). */
  readonly projectId: string;
  readonly title: string;
  readonly genre: string | null;
  readonly key: string;
  readonly bpm: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** The song's sections in order, for drawing its shape. */
  readonly sections: readonly ProjectSection[];
  /** The owner's Pro-mode mix changes (null = the standard mix). */
  readonly mixOverrides: MixOverrides | null;
  readonly mixUpdatedAt: string | null;
  /** The song's artwork, drawn in the background after its title (null: none, the brain has no image service). */
  readonly artwork: ProjectArtwork | null;
  /** What the lyrics are about, as last given to Write lyrics (null: never given); later rewrites keep it. */
  readonly lyricsAbout: string | null;
  readonly render: RenderInfo;
  /** The song's metre as its file stores it: present for three-four and six-eight only (a common-time song has none). */
  readonly timeSignature?: StoredTimeSignature;
}

export type ProjectArtwork =
  | { readonly state: 'drawing' }
  | { readonly state: 'done'; readonly url: string }
  | { readonly state: 'failed'; readonly message: string };

/** A genre as GET /api/genres lists it: its label and the metres its songs can have (common time first). */
export interface GenreInfo {
  readonly genre: string;
  readonly label: string;
  readonly metres: readonly TimeSignature[];
}

export interface ProjectSection {
  readonly name: string;
  /** The brain's section type tag (intro / verse / chorus / ...), if any. */
  readonly type: string | null;
  readonly bars: number;
}

export interface GeneratedSong {
  readonly id: string;
  readonly song: Song;
  readonly hash: string;
  readonly project: Project;
}

export interface ReplayResult {
  readonly id: string;
  readonly ok: boolean;
  readonly hash: string;
  readonly replayHash: string;
}

const songPath = (id: string) => `/api/songs/${encodeURIComponent(id)}`;

/** One kept version of a song: what made it ('created', 'edit', 'task:<kind>', 'back:<time>'). */
export interface SongVersion {
  readonly songId: string;
  readonly at: string;
  readonly label: string;
}

export class SongsApi {
  constructor(private readonly client: BrainClient = defaultBrainClient) {}

  list(signal?: AbortSignal): Promise<{ projects: Project[] }> {
    return this.client.get<{ projects: Project[] }>('/api/songs', { signal });
  }

  generate(body: GenerateRequest, signal?: AbortSignal): Promise<GeneratedSong> {
    return this.client.post<GeneratedSong>('/api/songs/generate', body, { signal });
  }

  /** Every genre with its label and metres (the New song dialog's metre picker). */
  genres(signal?: AbortSignal): Promise<{ genres: GenreInfo[] }> {
    return this.client.get<{ genres: GenreInfo[] }>('/api/genres', { signal });
  }

  /** A new empty song (no generated tracks): its style, key and tempo (40-240 bpm), and the metre picked (absent: common time). */
  createEmpty(body: { genre: string; key: string; bpm: number; title?: string; timeSignature?: TimeSignature }, signal?: AbortSignal): Promise<GeneratedSong> {
    return this.client.post<GeneratedSong>('/api/songs/empty', body, { signal });
  }

  get(id: string, signal?: AbortSignal): Promise<GeneratedSong> {
    return this.client.get<GeneratedSong>(songPath(id), { signal });
  }

  /** The song at an address (its project id, or a version it is or was on), as it is now. */
  getAt(key: string, signal?: AbortSignal): Promise<GeneratedSong> {
    return this.client.get<GeneratedSong>(`/api/projects/${encodeURIComponent(key)}`, { signal });
  }

  /** The song's kept versions, newest first (the History tab). */
  versions(key: string, signal?: AbortSignal): Promise<{ current: string; versions: SongVersion[] }> {
    return this.client.get<{ current: string; versions: SongVersion[] }>(`/api/projects/${encodeURIComponent(key)}/versions`, { signal });
  }

  /** Back to a kept version: it becomes the newest. */
  back(key: string, songId: string): Promise<GeneratedSong> {
    return this.client.post<GeneratedSong>(`/api/projects/${encodeURIComponent(key)}/back`, { songId });
  }

  save(id: string, song: Song, title?: string): Promise<GeneratedSong> {
    return this.client.put<GeneratedSong>(songPath(id), title ? { song, title } : { song });
  }

  /** Pro mode: save the song's mix changes (null = back to the standard mix). */
  saveMix(id: string, mixOverrides: MixOverrides | null): Promise<{ project: Project }> {
    return this.client.put<{ project: Project }>(`${songPath(id)}/mix`, { mixOverrides });
  }

  rename(id: string, title: string): Promise<{ project: Project }> {
    return this.client.patch<{ project: Project }>(songPath(id), { title });
  }

  remove(id: string): Promise<void> {
    return this.client.delete(songPath(id));
  }

  replay(id: string, signal?: AbortSignal): Promise<ReplayResult> {
    return this.client.post<ReplayResult>(`${songPath(id)}/replay`, {}, { signal });
  }

  render(id: string): Promise<RenderInfo> {
    return this.client.post<RenderInfo>(`${songPath(id)}/render`, {});
  }

  renderStatus(id: string, signal?: AbortSignal): Promise<RenderInfo> {
    return this.client.get<RenderInfo>(`${songPath(id)}/render`, { signal });
  }

  renderPeaks(id: string, bins: number, signal?: AbortSignal): Promise<RenderPeaks> {
    return this.client.get<RenderPeaks>(`${songPath(id)}/render/peaks?bins=${bins}`, { signal });
  }
}

export const songsApi = new SongsApi();

/** TanStack Query keys, centralised so cache invalidation has one source. */
export const songsQueryKeys = {
  list: ['songs'] as const,
  genres: ['genres'] as const,
  song: (id: string) => ['song', id] as const,
  at: (key: string) => ['song-at', key] as const,
  versions: (key: string) => ['song-versions', key] as const,
  render: (id: string) => ['song', id, 'render'] as const,
  peaks: (id: string, bins: number) => ['song', id, 'peaks', bins] as const,
};

/** True while a render is queued or running (poll until it settles). */
export function renderInFlight(r: RenderInfo | undefined): boolean {
  return r?.state === 'queued' || r?.state === 'running';
}

export function renderLabel(r: RenderInfo | undefined): string {
  switch (r?.state) {
    case undefined:
    case 'none':
      return 'not rendered';
    case 'unavailable':
      return 'exports are off here';
    case 'queued':
      return r.queuePosition ? `queued (${r.queuePosition} ahead)` : 'queued';
    case 'running':
      return r.step === 'lower' ? 'preparing…' : r.step === 'master' ? 'mastering…' : r.step === 'encode' ? 'encoding…' : 'rendering…';
    case 'done':
      return 'rendered';
    case 'failed':
      return 'render failed';
  }
}
