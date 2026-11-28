// The casting video's input for the video engine (@casperaki/video's CastingVideoInput,
// docs/superpowers/plans/2026-11-28-casting-5-scenes.md, Task 4): the latest casting soundtrack (its mixed WAV and its
// timeline), the song as it was when the soundtrack was made (its timing and words for the performance), the singer's
// avatar and the four judges' VRM files. Pure apart from the judges' files being checked: the soundtrack's levels come
// in measured.

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { CastingVideoInputSchema, JUDGE_IDS, type CastingVideoInput } from '@casperaki/video';
import type { Song } from '@casperaki/song-schema';

import { engineAvatarId, lyricLines, songTiming } from '../video/videoInput.js';
import type { CastingTimeline } from './timeline.js';

/** A judge's person: <judgesVrmDir>/<id>.vrm (~/casperaki-data/judges/vrm). */
export const judgeVrmPath = (judgesVrmDir: string, id: string): string => join(judgesVrmDir, `${id}.vrm`);

/** The judges' VRM files that are missing (absolute paths), none when all four are there. */
export function missingJudgeVrms(judgesVrmDir: string): string[] {
  return JUDGE_IDS.map((id) => judgeVrmPath(judgesVrmDir, id)).filter((f) => !existsSync(f));
}

/** The singer as the engine draws it: an anime avatar's recipe or a realistic avatar's VRM file. */
export type CastingSinger = CastingVideoInput['singer'];

/**
 * The song's levels for the performance, in song time from its start: the soundtrack's own loudness over the part of
 * it where the song plays (from performance.videoStartSeconds, for the song's length plus its fade).
 *
 * For now the master and the lead voice are the same curve, measured from the mixed soundtrack (RMS per bin): the plan
 * (Task 4) asks for the levels the browser measures for the music video (master and lead vocal apart) later; until
 * then the singer's mouth and the dancing follow the whole mix.
 */
export function performanceLevels(soundtrackLevels: readonly number[], timeline: Pick<CastingTimeline, 'binSeconds' | 'performance'>): number[] {
  const { binSeconds, performance } = timeline;
  const from = Math.round(performance.videoStartSeconds / binSeconds);
  const count = Math.ceil((performance.songToSeconds + performance.fadeSeconds) / binSeconds);
  if (from + count > soundtrackLevels.length) {
    throw new Error(
      `casting video: the soundtrack has ${soundtrackLevels.length} level bins (${(soundtrackLevels.length * binSeconds).toFixed(1)} s), but the performance runs to ${((from + count) * binSeconds).toFixed(1)} s`,
    );
  }
  return soundtrackLevels.slice(from, from + count);
}

export interface CastingVideoInputArgs {
  /** The castingSoundtrack task's result: the timeline (with its extra fields, `music` and the like). */
  readonly timeline: CastingTimeline;
  /** The song as the soundtrack was made from it (the task's input). */
  readonly song: Song;
  readonly title: string;
  readonly artist: string;
  readonly outcome: CastingVideoInput['outcome'];
  /** Each judge's vote (the script's): the ones who say yes stand up at the end. */
  readonly votes: CastingVideoInput['votes'];
  /** The mixed soundtrack: its absolute path, its length and its loudness per bin of timeline.binSeconds. */
  readonly soundtrack: { readonly path: string; readonly seconds: number; readonly levels: readonly number[] };
  /** The singer's avatar: its id (made letters and digits here), the singer's name, and its recipe or VRM file. */
  readonly singer: { readonly avatarId: string; readonly name: string } & ({ readonly recipe: NonNullable<CastingSinger['recipe']> } | { readonly vrm: string });
  /** The backing dancers on the stage during the performance (the owner's other avatars), at most four. */
  readonly dancers: readonly CastingVideoInputArgs['singer'][];
  /** Where the judges' VRM files are (<id>.vrm). */
  readonly judgesVrmDir: string;
}

/** The engine's CastingVideoInput (checked with its schema: a bad field throws naming it). */
export function castingVideoInput(args: CastingVideoInputArgs): CastingVideoInput {
  const missing = missingJudgeVrms(args.judgesVrmDir);
  if (missing.length) throw new Error(`casting video: the judges' VRM files are missing: ${missing.join(', ')}`);
  const levels = performanceLevels(args.soundtrack.levels, args.timeline);
  const timing = songTiming(args.song);
  return CastingVideoInputSchema.parse({
    title: args.title,
    artist: args.artist,
    audio: { path: args.soundtrack.path, durationSeconds: args.soundtrack.seconds },
    outcome: args.outcome,
    votes: args.votes,
    singer: { id: engineAvatarId(args.singer.avatarId), name: args.singer.name, ...('vrm' in args.singer ? { vrm: args.singer.vrm } : { recipe: args.singer.recipe }) },
    judges: JUDGE_IDS.map((id) => ({ id, vrm: judgeVrmPath(args.judgesVrmDir, id) })),
    dancers: args.dancers.map((d) => ({ id: engineAvatarId(d.avatarId), name: d.name, ...('vrm' in d ? { vrm: d.vrm } : { recipe: d.recipe }) })),
    song: { ...timing, lyrics: lyricLines(args.song), binSeconds: args.timeline.binSeconds, master: levels, voice: levels },
    timeline: args.timeline,
  });
}
