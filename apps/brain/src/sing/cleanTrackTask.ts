// Clean up an uploaded track (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md; owner 2026-11-29:
// "a right-click action on a track like that and offer the pipeline - dereverberation, etc."): its take through the
// vocals service's clean stage with the steps the user ticked (separate: the voice taken out of the music behind it;
// dereverb: the room's reverb taken out; chain: the vocal chain every sung take gets), levelled as the upload was
// (the Vocals group to -16.8 LUFS, others to -24) and stored as a new take. The timing is kept, so the result only
// swaps the track's audio (setUserAudioTake); its start, group and notes stay.
//
// Steps: recording (the take decoded to WAV), the service's own steps, store (levelled and stored).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { setUserAudioTake } from '@casperaki/arrangement';
import { artifactOutput, Sha256Schema, userAudioTracks, type Song } from '@casperaki/song-schema';

import { ACE_LAYER_LUFS } from '../ace/aceLayerTask.js';
import { storeLevelledTake } from '../audio/levelledTake.js';
import type { TaskJobs, TaskStep } from '../store.js';
import { CancelledError, followJob, LEAD_TAKE_LUFS, SongChangedError, wavSeconds } from './singTask.js';
import { decodeToWav } from './transcribeTask.js';
import { JobLostError, type VocalsClient } from './vocalsClient.js';

export const CleanTrackOptionsSchema = z
  .object({ track: z.string().min(1), separate: z.boolean(), dereverb: z.boolean(), chain: z.boolean() })
  .strict()
  .refine((o) => o.separate || o.dereverb || o.chain, 'choose at least one step: separate, dereverb or chain');
export type CleanTrackOptions = z.infer<typeof CleanTrackOptionsSchema>;

export const CleanTrackResultSchema = z
  .object({ track: z.string().min(1), sha256: Sha256Schema, durationSeconds: z.number().positive(), lufs: z.number().finite() })
  .strict();
export type CleanTrackResult = z.infer<typeof CleanTrackResultSchema>;

/** The message a cleanTrack result fails with when its track is gone. */
export const CLEAN_TRACK_GONE = 'The uploaded track was removed while it was being cleaned up: clean it up again';

export interface CleanTrackContext {
  /** The song as it was when the task started. */
  readonly input: Song;
  readonly options: CleanTrackOptions;
  readonly client: VocalsClient;
  /** BRAIN_VOCAL_TAKES_DIR. */
  readonly takesDir: string;
  /** The task's own files folder. */
  readonly filesDir: string;
  readonly ffmpegBin: string;
  readonly pollMs: number;
  readonly signal: AbortSignal;
  /** The service job recorded before a restart (resumed), or null for a fresh start. */
  readonly jobs: TaskJobs | null;
  readonly setJobs: (jobs: TaskJobs) => void;
  readonly setSteps: (steps: TaskStep[]) => void;
  readonly now: () => string;
}

const LABELS = { recording: 'Reading the track', store: 'Storing the cleaned track' } as const;
type StepId = keyof typeof LABELS;

/** Runs Clean up on an uploaded track: the cleaned take. */
export async function runCleanTrack(ctx: CleanTrackContext): Promise<CleanTrackResult> {
  const options = CleanTrackOptionsSchema.parse(ctx.options);
  const { track } = options;
  const upload = userAudioTracks(ctx.input).find((a) => a.attachedTo.instrument === track);
  if (!upload) throw new Error(`the song has no uploaded track "${track}"`);
  const brain = new Map<StepId, TaskStep>((Object.keys(LABELS) as StepId[]).map((id) => [id, { id, label: LABELS[id], state: 'waiting' }]));
  let service: TaskStep[] = [];
  const publish = () => ctx.setSteps([brain.get('recording')!, ...service, brain.get('store')!]);
  const run = async <T>(id: StepId, fn: () => Promise<{ value: T; text: string }>): Promise<T> => {
    if (ctx.signal.aborted) throw new CancelledError();
    const startedAt = ctx.now();
    brain.set(id, { id, label: LABELS[id], state: 'running', startedAt });
    publish();
    try {
      const { value, text } = await fn();
      brain.set(id, { id, label: LABELS[id], state: 'done', startedAt, finishedAt: ctx.now(), text });
      publish();
      return value;
    } catch (err) {
      brain.set(id, { id, label: LABELS[id], state: 'failed', startedAt, finishedAt: ctx.now(), text: err instanceof Error ? err.message : String(err) });
      publish();
      throw err;
    }
  };
  mkdirSync(ctx.filesDir, { recursive: true });

  let job = ctx.jobs?.clean;
  if (job === undefined) {
    const wav = await run('recording', async () => {
      const src = join(ctx.takesDir, `${artifactOutput(upload).sha256}.ogg`);
      if (!existsSync(src)) throw new Error(`the audio of "${track}" (${artifactOutput(upload).sha256}.ogg) is missing from the takes`);
      const dest = join(ctx.filesDir, 'track.wav');
      await decodeToWav(ctx.ffmpegBin, src, dest, 1);
      const data = readFileSync(dest);
      return { value: data, text: `${wavSeconds(data, 'the track').toFixed(1)} s` };
    });
    if (ctx.signal.aborted) throw new CancelledError();
    job = await ctx.client.submit({ stage: 'clean', audio: wav.toString('base64'), separate: options.separate, dereverb: options.dereverb, chain: options.chain });
    ctx.setJobs({ clean: job });
  }
  let cleaned: Buffer;
  try {
    cleaned = await followJob({ client: ctx.client, filesDir: ctx.filesDir, pollMs: ctx.pollMs, signal: ctx.signal }, 'clean', job, (steps) => {
      service = steps;
      publish();
    });
  } catch (err) {
    if (err instanceof JobLostError) throw new Error('the vocal service lost the job: clean up again');
    throw err;
  }
  return run('store', async () => {
    const src = join(ctx.filesDir, 'clean', 'clean.wav');
    mkdirSync(join(ctx.filesDir, 'clean'), { recursive: true });
    writeFileSync(src, cleaned);
    const lufs = upload.attachedTo.group === 'vocals' ? LEAD_TAKE_LUFS : ACE_LAYER_LUFS;
    const decoded = join(ctx.filesDir, 'clean', 'decoded.wav');
    await decodeToWav(ctx.ffmpegBin, src, decoded, 1);
    const durationSeconds = Math.round(wavSeconds(readFileSync(decoded), 'the cleaned track') * 1e6) / 1e6;
    const sha256 = await storeLevelledTake({ ffmpegBin: ctx.ffmpegBin, src, takesDir: ctx.takesDir, targetLufs: lufs, workDir: join(ctx.filesDir, 'clean') });
    return { value: CleanTrackResultSchema.parse({ track, sha256, durationSeconds, lufs }), text: `levelled to ${lufs} LUFS` };
  });
}

/** The song with a cleanTrack result's audio on its track. A changed song (SongChangedError) when the track is gone. */
export function cleanedInto(song: Song, result: CleanTrackResult): Song {
  const r = CleanTrackResultSchema.parse(result);
  if (!userAudioTracks(song).some((a) => a.attachedTo.instrument === r.track)) throw new SongChangedError(`the song has no uploaded track "${r.track}"`, CLEAN_TRACK_GONE);
  return setUserAudioTake(song, r.track, r);
}
