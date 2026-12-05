/**
 * Brain live-casting API — matches `apps/brain/src/routes/casting.ts`:
 *   GET /api/songs/:id/casting/timeline   the latest casting soundtrack's timeline (404: the song has no casting)
 *   GET /api/songs/:id/casting/live       the live player's manifest
 */
import { BrainError } from './client';
import { defaultBrainClient } from './client';
import type { Project } from './songs';

export interface LiveCastingManifest {
  readonly key: string;
  readonly compositionId: string;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds: number;
  readonly props: unknown;
  /** The staged files' URL folder (ends with "/"). */
  readonly filesBase: string;
  readonly audioUrl: string;
}

export interface CastingEntry {
  readonly songId: string;
  readonly title: string;
}

const castingPath = (id: string) => `/api/songs/${encodeURIComponent(id)}/casting`;

/** The projects that have a casting soundtrack (asked per song; 404 = none). */
export async function castingsOf(projects: readonly Project[], signal?: AbortSignal): Promise<CastingEntry[]> {
  const found = await Promise.all(
    projects.map(async (p) => {
      try {
        await defaultBrainClient.get<unknown>(`${castingPath(p.id)}/timeline`, { signal });
        return { songId: p.id, title: p.title };
      } catch (err) {
        if (err instanceof BrainError && err.status === 404) return null;
        throw err;
      }
    }),
  );
  return found.filter((c): c is CastingEntry => c !== null);
}

/** The manifest's address: landscape (laptops first), with the rapper when the song is rapped. */
export function liveCastingPath(songId: string, rapperId: string | null): string {
  return `${castingPath(songId)}/live?orientation=landscape${rapperId === null ? '' : `&rapperId=${encodeURIComponent(rapperId)}`}`;
}

export function liveCasting(songId: string, rapperId: string | null, signal?: AbortSignal): Promise<LiveCastingManifest> {
  return defaultBrainClient.get<LiveCastingManifest>(liveCastingPath(songId, rapperId), { signal });
}
