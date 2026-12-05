/**
 * Brain live-casting API — matches `apps/brain/src/routes/casting.ts` (the list of castings: ./talent.ts):
 *   GET /api/songs/:id/casting/live       the live player's manifest
 */
import { defaultBrainClient } from './client';

export interface LiveCastingManifest {
  readonly key: string;
  readonly compositionId: string;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds: number;
  readonly props: unknown;
  /** The casting's own files' URL folder (ends with "/"): the files in localFiles, and the soundtrack. */
  readonly filesBase: string;
  /** Every other file of the scene, at an address shared by all castings (the browser keeps them). */
  readonly sharedBase: string;
  readonly localFiles: readonly string[];
  readonly audioUrl: string;
}

const castingPath = (id: string) => `/api/songs/${encodeURIComponent(id)}/casting`;

/** The manifest's address: landscape (laptops first), with the rapper when the song is rapped. */
export function liveCastingPath(songId: string, rapperId: string | null): string {
  return `${castingPath(songId)}/live?orientation=landscape${rapperId === null ? '' : `&rapperId=${encodeURIComponent(rapperId)}`}`;
}

export function liveCasting(songId: string, rapperId: string | null, signal?: AbortSignal): Promise<LiveCastingManifest> {
  return defaultBrainClient.get<LiveCastingManifest>(liveCastingPath(songId, rapperId), { signal });
}
