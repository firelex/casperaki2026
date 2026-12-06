/**
 * Brain 1 in 360 API (docs/superpowers/specs/2026-12-05-talent-submit-design.md, "The brain's API for 1 in 360"),
 * open to every signed-in user:
 *   GET  /api/talent/singers               the user's avatars with their singer voice
 *   GET  /api/talent/songs?avatarId=<id>   the user's songs this avatar can perform (sung by its voice, with a chorus)
 *   POST /api/talent/castings              submit a casting → 202 { casting }; 400 naming the reason
 *   GET  /api/talent/castings              the user's castings, newest first
 */
import { defaultBrainClient, type BrainClient } from './client';

/** A singer: an avatar's look and its singing voice (null when the avatar has no voice yet). */
export interface TalentSinger {
  readonly id: string;
  readonly name: string;
  readonly portraitUrl: string;
  readonly singerId: string | null;
  readonly voiceName: string | null;
  /** The singer's backstory, written in the designer (null: none). */
  readonly backstory: string | null;
}

/** A song the chosen singer can perform. `rapInPerformance`: the recut performance has a rap part (a rapper is needed). */
export interface TalentSong {
  readonly songId: string;
  readonly title: string;
  readonly hasRap: boolean;
  readonly rapInPerformance: boolean;
}

export type TalentCastingState = 'writing' | 'voicing' | 'ready' | 'failed';

export interface TalentCasting {
  readonly songId: string;
  readonly title: string;
  readonly singerName: string;
  /** The rapper chosen at submit (a rapped song), or null: the live player is asked for them. */
  readonly rapperId: string | null;
  readonly state: TalentCastingState;
  readonly step?: string;
  /** 0 to 100, from the tasks' steps. */
  readonly percent?: number;
  /** Why it failed (state failed). */
  readonly message?: string;
  /** Its live show can be watched: the performance is ready (the judges' part may still be in the making). */
  readonly playable: boolean;
  readonly updatedAt: string;
}

export interface NewCasting {
  readonly songId: string;
  readonly avatarId: string;
  readonly backstory?: string;
  readonly rapperId?: string;
}

export const talentCastingsQueryKey = ['talent', 'castings'] as const;
export const talentSingersQueryKey = ['talent', 'singers'] as const;
export const talentSongsQueryKey = (avatarId: string) => ['talent', 'songs', avatarId] as const;

/** The API over a brain client (tests pass one with their own fetch). */
export const talentApiOf = (client: BrainClient) => ({
  async singers(signal?: AbortSignal): Promise<TalentSinger[]> {
    return (await client.get<{ singers: TalentSinger[] }>('/api/talent/singers', { signal })).singers;
  },
  async songs(avatarId: string, signal?: AbortSignal): Promise<TalentSong[]> {
    return (await client.get<{ songs: TalentSong[] }>(`/api/talent/songs?avatarId=${encodeURIComponent(avatarId)}`, { signal })).songs;
  },
  async castings(signal?: AbortSignal): Promise<TalentCasting[]> {
    return (await client.get<{ castings: TalentCasting[] }>('/api/talent/castings', { signal })).castings;
  },
  async submit(body: NewCasting): Promise<TalentCasting> {
    return (await client.post<{ casting: TalentCasting }>('/api/talent/castings', body)).casting;
  },
});

export const talentApi = talentApiOf(defaultBrainClient);
