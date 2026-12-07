/**
 * Brain live-casting API — matches `apps/brain/src/routes/casting.ts` (the list of castings: ./talent.ts):
 *   GET /api/songs/:id/casting/live         the live player's manifest (202 { state: 'pending' } while a casting's
 *                                           performance is being made)
 *   GET /api/songs/:id/casting/live/judges  a casting's judges' part (202 { state: 'pending' } while it is being made;
 *                                           409 with the task's own message when it failed)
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
  /** The soundtrack's MP3: the whole casting's, or (a judges-pending casting) the performance piece's. */
  readonly audioUrl: string;
  /** A judges-pending casting only (props.input.timeline.judgesPending): the hold piece's MP3, played from the
   *  performance's end while the judges' part is not there yet, and where in it (seconds) the verdict music is alone,
   *  which the player loops to the piece's end until the judges arrive. */
  readonly holdUrl?: string;
  readonly holdLoopFromSeconds?: number;
}

/** The brain is still making the casting's performance (or its judges' part). */
export interface LiveCastingPending {
  readonly state: 'pending';
}

/** A judges-pending casting's judges' part: the final stage timeline (the engine's CastingTimeline), the judges' piece
 *  as an MP3, and where it starts in the show (the judges segment's start, in seconds); and the late judges' piece (the
 *  judges from the first line, no applause, the verdict music at its level at once: played when the part came late) and
 *  where it starts (the first line, in seconds, on the final timeline); and the whole soundtrack, for the MP4 export. */
export interface LiveCastingJudges {
  readonly timeline: unknown;
  /** The verdict the judges' script was written with (the judges-pending scene's is a stand-in). */
  readonly verdict: { readonly outcome: 'fourYes' | 'threeOne' | 'notThisTime'; readonly votes: Readonly<Record<'ice' | 'nicky' | 'love' | 'bob', 'yes' | 'no'>> };
  readonly audioUrl: string;
  readonly startSeconds: number;
  readonly lateAudioUrl: string;
  readonly lateStartSeconds: number;
  /** The whole soundtrack (WAV) as the final timeline plays it, from the first frame: what the MP4 export encodes. */
  readonly soundtrackUrl: string;
}

const castingPath = (id: string) => `/api/songs/${encodeURIComponent(id)}/casting`;

/** Every live query of a song's casting (its manifests and judges' parts): removed when the song is cast again, so the
 *  player never shows the previous casting. */
export const liveCastingQueriesKey = (songId: string) => ['talent', 'live', songId] as const;
/** The manifest's query, by song and rapper. */
export const liveCastingQueryKey = (songId: string, rapperId: string | null) => [...liveCastingQueriesKey(songId), 'manifest', rapperId] as const;
/** The judges' part's query, by song and casting (the script task the manifest's timeline names; null: none asked for). */
export const liveJudgesQueryKey = (songId: string, scriptTaskId: string | null) => [...liveCastingQueriesKey(songId), 'judges', scriptTaskId] as const;

/** The manifest's address: landscape (laptops first), with the rapper when the song is rapped. */
export function liveCastingPath(songId: string, rapperId: string | null): string {
  return `${castingPath(songId)}/live?orientation=landscape${rapperId === null ? '' : `&rapperId=${encodeURIComponent(rapperId)}`}`;
}

export function liveCasting(songId: string, rapperId: string | null, signal?: AbortSignal): Promise<LiveCastingManifest | LiveCastingPending> {
  return defaultBrainClient.get<LiveCastingManifest | LiveCastingPending>(liveCastingPath(songId, rapperId), { signal });
}

/** The casting's judges' part, or pending; a failed one throws (BrainError 409 with the task's own message). */
export function liveCastingJudges(songId: string, signal?: AbortSignal): Promise<LiveCastingJudges | LiveCastingPending> {
  return defaultBrainClient.get<LiveCastingJudges | LiveCastingPending>(`${castingPath(songId)}/live/judges`, { signal });
}
