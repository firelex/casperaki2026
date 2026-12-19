// Sing ad-libs (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): the song's Ad-libs lane (written by
// writeAdlibs, packages/arrangement edits/adlibs.ts) sung by the vocals service's adlibs stage with the singer chosen
// for the ad-libs, seeded by the take number. The takes are stored 9 dB under the lead's level (as the backings) and
// put on the Ad-libs lane on apply (applyAdlibTakes), refused when the song changed under them meanwhile.
//
// Steps: the service's own (SoulX per section, the vocal chain per section, the levels), then the brain's store step.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import type { SungTake } from '@casperaki/arrangement';
import { ADLIBS_TRACK, adlibsOf, beatsPerBar, laneSungNotes, timeSignatureOf, type Song } from '@casperaki/song-schema';

import { integratedLoudnessOf } from '../audio/loudness.js';
import type { SingerVoiceFiles } from '../routes/singers.js';
import type { TaskJobs, TaskStep } from '../store.js';
import { CancelledError, encodeTake, followJob, LEAD_TAKE_LUFS, wavSeconds, type SingResult } from './singTask.js';
import { JobLostError, type VocalsClient } from './vocalsClient.js';

export const ADLIBS_STAGE = 'adlibs';
const TAKE_KIND = 'soulx-vocal' as const;
const MODEL = { modelId: 'Soul-AILab/SoulX-Singer', modelVersion: 'SoulX-Singer' } as const;
/** The ad-libs' level: 6 dB under the lead (owner 2026-12-13: at the backings' 9 dB under "probably a tad too soft"). */
const ADLIBS_DB = -6;
export const ADLIBS_LUFS = LEAD_TAKE_LUFS + ADLIBS_DB;

const AdlibsJsonSchema = z.object({
  takes: z.array(
    z
      .object({
        segment: z.string().min(1),
        track: z.literal(ADLIBS_TRACK),
        kind: z.literal(TAKE_KIND),
        file: z.string().min(1),
        durationSeconds: z.number(),
        variants: z.object({ dry: z.string().min(1) }).strict(),
      })
      .strict(),
  ),
});

export interface AdlibsContext {
  readonly taskId: string;
  /** The song as it was when the task started. */
  readonly input: Song;
  readonly client: VocalsClient;
  /** The task's own files folder (<BRAIN_TASK_FILES_DIR>/<task id>). */
  readonly filesDir: string;
  /** BRAIN_VOCAL_TAKES_DIR. */
  readonly takesDir: string;
  readonly ffmpegBin: string;
  readonly pollMs: number;
  readonly signal: AbortSignal;
  /** The service job recorded before a restart (resumed), or null for a fresh start. */
  readonly jobs: TaskJobs | null;
  readonly setJobs: (jobs: TaskJobs) => void;
  readonly setSteps: (steps: TaskStep[]) => void;
  readonly now: () => string;
  /** The ad-libs' singer's voice (the singer the song's ad-libs settings name). */
  readonly voice: SingerVoiceFiles;
}

/** The beats (from the section start) where the Ad-libs lane's phrases start: its first note, and each note after one
 *  that ends a phrase. */
export function adlibPhraseStarts(song: Song, segment: string): number[] {
  type Ev = { type?: string; endOfPhrase?: boolean };
  const per = beatsPerBar(timeSignatureOf(song));
  const bars = (song.arrangement[segment]?.overrides?.[ADLIBS_TRACK] as { bars?: { notes?: Record<string, Ev[]> }[] } | undefined)?.bars ?? [];
  const events = bars
    .flatMap((bar, i) => Object.entries(bar.notes ?? {}).flatMap(([beat, evs]) => evs.filter((e) => e.type === 'vocalNote').map((e) => ({ at: i * per + Number.parseFloat(beat), end: e.endOfPhrase === true }))))
    .sort((a, b) => a.at - b.at);
  return events.filter((_, k) => k === 0 || events[k - 1]!.end).map((e) => e.at);
}

/** The sections the song's ad-libs are sung in (those of its settings with ad-lib notes), in song order; an Error when
 *  the song has no ad-libs. */
export function adlibSections(song: Song): string[] {
  const settings = adlibsOf(song);
  if (settings === undefined) throw new Error('The song has no ad-libs: write them first (Add ad-libs).');
  const sections = song.songStructure.map((s) => s.name).filter((n) => settings.sections.includes(n) && laneSungNotes(song, n, ADLIBS_TRACK).length > 0);
  if (sections.length === 0) throw new Error('The song has no ad-lib notes to sing: write the ad-libs again.');
  return sections;
}

/** The adlibs stage's params; the song's metre explicitly (`beats_per_bar`, `time_signature`), as for Sing. */
export function adlibsParams(song: Song, voice: SingerVoiceFiles): Record<string, unknown> {
  const settings = adlibsOf(song)!;
  const ts = timeSignatureOf(song);
  return {
    stage: ADLIBS_STAGE,
    bpm: song.bpm,
    beats_per_bar: beatsPerBar(ts),
    time_signature: ts,
    seed: settings.take,
    voice: { audio: voice.audio, meta: voice.meta },
    formant_semitones: voice.formantSemitones,
    sections: adlibSections(song).map((segment) => ({
      segment,
      section_bars: song.songStructure.find((s) => s.name === segment)!.bars.length,
      // nothing sung after the ad-libs: the last phrase rings out into the take's tail
      rest_after_beats: null,
      notes: laneSungNotes(song, segment, ADLIBS_TRACK).map((n) => ({ start: n.start, duration: n.duration, midi: n.midi, word: n.word, phonemes: n.phonemes })),
      phrase_starts: adlibPhraseStarts(song, segment),
    })),
  };
}

/** Runs Sing ad-libs: its result (no melody, the Ad-libs takes). */
export async function runAdlibs(ctx: AdlibsContext): Promise<SingResult> {
  const sections = adlibSections(ctx.input);
  const store: TaskStep = { id: 'store-takes', label: 'Store the takes', state: 'waiting' };
  let service: TaskStep[] = [];
  const publish = () => ctx.setSteps([...service, store]);
  if (ctx.jobs === null) rmSync(ctx.filesDir, { recursive: true, force: true });
  mkdirSync(ctx.filesDir, { recursive: true });

  let job = ctx.jobs?.adlibs;
  if (job === undefined) {
    if (ctx.signal.aborted) throw new CancelledError();
    job = await ctx.client.submit(adlibsParams(ctx.input, ctx.voice));
    ctx.setJobs({ adlibs: job });
  }
  let file: Buffer;
  try {
    file = await followJob(ctx, ADLIBS_STAGE, job, (steps) => {
      service = steps;
      publish();
    });
  } catch (err) {
    if (err instanceof JobLostError) throw new Error('the vocal service lost the job: sing the ad-libs again');
    throw err;
  }
  const sung = AdlibsJsonSchema.parse(JSON.parse(file.toString('utf8')));
  const got = sung.takes.map((t) => t.segment);
  const missing = sections.filter((s) => !got.includes(s));
  if (missing.length > 0) throw new Error(`the vocal service's adlibs.json has no take for ${missing.join(', ')}`);
  const extra = got.filter((s) => !sections.includes(s));
  if (extra.length > 0) throw new Error(`the vocal service's adlibs.json has takes nobody asked for: ${extra.join(', ')}`);

  const startedAt = ctx.now();
  Object.assign(store, { state: 'running', startedAt });
  publish();
  try {
    const fileOf = (f: string) => join(ctx.filesDir, ADLIBS_STAGE, f);
    for (const t of sung.takes) {
      for (const f of [t.file, t.variants.dry]) {
        if (!existsSync(fileOf(f))) throw new Error(`the take ${f} (the ad-libs of ${t.segment}) was not among the files the vocal service's steps made`);
      }
    }
    // one gain for every ad-lib take, measured on them together, so they keep their levels to each other
    const gainDb = ADLIBS_LUFS - (await integratedLoudnessOf(ctx.ffmpegBin, sung.takes.map((t) => fileOf(t.file)), 'the ad-lib takes'));
    mkdirSync(ctx.takesDir, { recursive: true });
    const keep = async (f: string): Promise<{ sha256: string; durationSeconds: number }> => {
      if (ctx.signal.aborted) throw new CancelledError();
      const durationSeconds = wavSeconds(readFileSync(fileOf(f)), f);
      const tmp = join(ctx.takesDir, `.${ctx.taskId}-${ADLIBS_STAGE}-${f}.ogg`);
      await encodeTake(ctx.ffmpegBin, fileOf(f), tmp, gainDb);
      const sha256 = createHash('sha256').update(readFileSync(tmp)).digest('hex');
      const dest = join(ctx.takesDir, `${sha256}.ogg`);
      if (existsSync(dest)) unlinkSync(tmp);
      else renameSync(tmp, dest);
      return { sha256, durationSeconds };
    };
    const takes: SungTake[] = [];
    for (const t of sung.takes) {
      const main = await keep(t.file);
      takes.push({ segment: t.segment, track: ADLIBS_TRACK, kind: TAKE_KIND, ...main, ...MODEL, seed: adlibsOf(ctx.input)!.take, variants: { dry: await keep(t.variants.dry) } });
    }
    Object.assign(store, { state: 'done', finishedAt: ctx.now(), text: `${takes.length} ad-lib takes stored at ${ADLIBS_LUFS.toFixed(1)} LUFS`, numbers: { takes: takes.length } });
    publish();
    return { melody: {}, takes };
  } catch (err) {
    Object.assign(store, { state: 'failed', finishedAt: ctx.now(), startedAt, text: err instanceof Error ? err.message : String(err) });
    publish();
    throw err;
  }
}
