// The Sing task (docs/superpowers/specs/2026-11-25-sing-and-transcribe-design.md, "Steps"): the brain plans who sings
// what (src/sing/plan.ts), the vocals service's sing stage sings it with SoulX-Singer (every section's lead from the
// Vocal lane, the backing vocals re-pitched from the lead, every take through the vocal chain), and the brain stores
// the takes. Every step, the brain's and the service's, is recorded on the task in the order it runs; each service
// step's files are copied into the task's files folder as the step finishes. The result ({ melody, takes }) goes into
// the song on apply, unless a sung section changed meanwhile (`checkUnchanged`). The melody is the Vocal lane's own
// notes: Sing keeps the melody exactly as written.
//
// The brain only sends requests and waits (the service does the model work); it polls the service every `pollMs`.

import type { SingerVoiceFiles } from '../routes/singers.js';
import { dropLeadOf, dropOf, DropChopsSchema, makeDropChops, type DropChops } from './dropChops.js';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { applySungVocals, SungMelodySchema, type SungMelody, type SungTake } from '@casperaki/arrangement';
import { beatsPerBar, canonicalStringifySong, lineFingerprint, linePartsOf, lyricLineStartsOf, sungLines, SUNG_TAKE_KINDS, TakeLineSchema, tightenedVocals, timeSignatureOf, vocalTakeFingerprint, type Song, type TakeLine, type TakeLinePart, type TimeSignature } from '@casperaki/song-schema';
import { TAKE_DELAY_MS } from '@casperaki/song-schema/vocal-fx-moments';

import { integratedLoudnessOf } from '../audio/loudness.js';
import type { TaskJobs, TaskStep } from '../store.js';
import { planLines, planSinging, type LinesChoice, type SingPlan, type SungNote } from './plan.js';
import type { ServiceStep, VocalsClient } from './vocalsClient.js';

/** The message a Sing task fails with when a sung section changed before its result went in. */
export const SONG_CHANGED = 'The song changed while it was being sung: sing again';

// Backing vocals under their section's lead (dB, loudness of the singing parts): the owner's demo. In song-schema, so
// playback can set other parts (vocal chops under the singing) to the backings' level too.
import { BACKING_DB, LEAD_TAKE_LUFS } from '@casperaki/song-schema/vocal-take-input';
export { BACKING_DB, LEAD_TAKE_LUFS };

/** Every take Sing makes is SoulX-Singer's. */
const TAKE_KIND = 'soulx-vocal' as const;
/** A sung take's other versions (docs/superpowers/specs/2026-12-05-vocal-render-design.md). */
const TAKE_VARIANTS = ['dry', 'loose', 'looseDry'] as const;
const MODEL = { modelId: 'Soul-AILab/SoulX-Singer', modelVersion: 'SoulX-Singer + SoulX-Singer-SVC' } as const;

/** The task was cancelled. */
/** A vocal service job that ended in an error: its message is the service's. */
export class ServiceJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceJobError';
  }
}

export class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'CancelledError';
  }
}

/** A sung section changed between the task's start and its apply. */
export class SongChangedError extends Error {
  constructor(
    readonly detail: string,
    message: string = SONG_CHANGED,
  ) {
    super(message);
    this.name = 'SongChangedError';
  }
}

const SungTakeSchema = z
  .object({
    segment: z.string().min(1),
    track: z.string().min(1),
    kind: z.enum(SUNG_TAKE_KINDS),
    sha256: z.string().regex(/^[0-9a-f]{64}$/u),
    durationSeconds: z.number().positive(),
    modelId: z.string().min(1),
    modelVersion: z.string().min(1),
    seed: z.number().int().optional(),
    variants: z
      .object(Object.fromEntries(TAKE_VARIANTS.map((k) => [k, z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/u), durationSeconds: z.number().positive() }).strict()])))
      .partial()
      .strict()
      .optional(),
    // A lead take's lines (line takes) and the gain the take was stored with.
    lines: z.array(TakeLineSchema).optional(),
    gainDb: z.number().finite().optional(),
    singerId: z.string().min(1).optional(),
    // A section with a pickup: the take starts this many beats before it (pipeline/sing.py).
    leadInBeats: z.number().positive().optional(),
  })
  .strict();

/** A vocal level older Sing results carry: Sing measured the vocals against the backing and set the song's vocals fader
 *  until 2026-12-05 (owner: "let's not allow Sing to change this going forward"). Read so those results still parse;
 *  never applied. */
export const VocalLevelSchema = z.object({ vocalsLufs: z.number(), backingLufs: z.number(), faderDb: z.number() }).strict();
/** A lines re-sing's re-sung lines: every re-sung section (reuses too) and the beat range of each line sung again
 *  (the vocal effects on them are dropped or placed again on apply). */
export const ResungSchema = z.array(z.object({ segment: z.string().min(1), startBeat: z.number().finite(), endBeat: z.number().finite() }).strict());
export type Resung = z.infer<typeof ResungSchema>;
export const SingResultSchema = z
  .object({ melody: SungMelodySchema, takes: z.array(SungTakeSchema), vocalLevel: VocalLevelSchema.optional(), chops: DropChopsSchema.optional(), resung: ResungSchema.optional() })
  .strict();
export type SingResult = { melody: SungMelody; takes: SungTake[]; vocalLevel?: z.infer<typeof VocalLevelSchema>; chops?: DropChops; resung?: Resung };

/** The sing stage's sing.json. */
const SingJsonSchema = z.object({
  takes: z.array(
    z.object({
      segment: z.string().min(1),
      track: z.string().min(1),
      kind: z.literal(TAKE_KIND),
      file: z.string().min(1),
      durationSeconds: z.number(),
      // The take's other versions (pipeline/sing.py): without the vocal chain, as sung, and both.
      variants: z.object(Object.fromEntries(TAKE_VARIANTS.map((k) => [k, z.string().min(1)]))).partial().strict(),
      // A section with a pickup (owner 2026-12-13): the take starts this many beats (a bar) before the section.
      leadInBeats: z.number().positive().optional(),
      // A lead take's every sung line as its own file (<segment>_line<k>.wav, mono float WAV at SoulX's rate), placed
      // at start_sample in the section (docs/superpowers/specs/2026-12-11-line-takes-design.md).
      lines: z
        .array(z.object({ index: z.number().int().min(0), file: z.string().min(1), start_sample: z.number().int().min(0), sample_rate: z.number().int().positive() }).strict())
        .optional(),
    }),
  ),
});
type SungFile = z.infer<typeof SingJsonSchema>['takes'][number];

export interface SingContext {
  readonly taskId: string;
  /** The song as it was when the task started. */
  readonly input: Song;
  readonly client: VocalsClient;
  /** The task's own files folder (<BRAIN_TASK_FILES_DIR>/<task id>). */
  readonly filesDir: string;
  /** Where takes are stored as <sha256>.ogg, and their line recordings as <sha256>.wav (BRAIN_VOCAL_TAKES_DIR). */
  readonly takesDir: string;
  readonly ffmpegBin: string;
  readonly pollMs: number;
  readonly signal: AbortSignal;
  /** The service jobs recorded before a restart (resumed), or null for a fresh start. */
  readonly jobs: TaskJobs | null;
  readonly setJobs: (jobs: TaskJobs) => void;
  /** Records the steps on the task (and tells pages); does nothing once the task is no longer running. */
  readonly setSteps: (steps: TaskStep[]) => void;
  readonly now: () => string;
  /** The singer's voice reference and its description (absolute paths), sent to the vocals service. */
  readonly voice: SingerVoiceFiles;
  /** The singer (recorded on each lead take with lines: a lines re-sing sings with the take's own singer). */
  readonly singerId: string;
  /** The sections to sing (the user's choice); none: every section with a melody. */
  readonly sections?: readonly string[];
  /** A lines re-sing: only these lines of these sections (planLines). */
  readonly lines?: readonly LinesChoice[];
}

type BrainStepId = 'plan' | 'store-takes' | 'chops';
const BRAIN_LABELS: Record<BrainStepId, string> = {
  plan: 'Plan who sings what',
  'store-takes': 'Store the takes',
  chops: 'Chop the chorus into the drops',
};

/** The task's steps: the brain's two around the sing stage's, in the order they run. */
class StepLog {
  private readonly brain: Record<BrainStepId, TaskStep> = {
    plan: { id: 'plan', label: BRAIN_LABELS.plan, state: 'waiting' },
    'store-takes': { id: 'store-takes', label: BRAIN_LABELS['store-takes'], state: 'waiting' },
    chops: { id: 'chops', label: BRAIN_LABELS.chops, state: 'waiting' },
  };
  private sing: TaskStep[] = [];
  private last = '';

  /** Only a song whose genre has a drop shows the chops step. */
  constructor(
    private readonly ctx: SingContext,
    private readonly withChops = false,
  ) {}

  private publish(): void {
    const steps = [this.brain.plan, ...this.sing, this.brain['store-takes'], ...(this.withChops ? [this.brain.chops] : [])];
    const key = JSON.stringify(steps);
    if (key === this.last) return;
    this.last = key;
    this.ctx.setSteps(steps);
  }

  service(steps: TaskStep[]): void {
    this.sing = steps;
    this.publish();
  }

  /** Runs a brain step: running, then done with its text and numbers (or failed with the error). */
  async run<T>(id: BrainStepId, fn: () => Promise<{ value: T; text: string; numbers?: Record<string, number> }>): Promise<T> {
    if (this.ctx.signal.aborted) throw new CancelledError();
    const startedAt = this.ctx.now();
    this.brain[id] = { id, label: BRAIN_LABELS[id], state: 'running', startedAt };
    this.publish();
    try {
      const { value, text, numbers } = await fn();
      this.brain[id] = { id, label: BRAIN_LABELS[id], state: 'done', startedAt, finishedAt: this.ctx.now(), text, ...(numbers ? { numbers } : {}) };
      this.publish();
      return value;
    } catch (err) {
      this.brain[id] = { id, label: BRAIN_LABELS[id], state: 'failed', startedAt, finishedAt: this.ctx.now(), text: err instanceof Error ? err.message : String(err) };
      this.publish();
      throw err;
    }
  }
}

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

/** Sing's service stage; its step files are kept in its own subfolder of the task's files folder. */
export const SING_STAGE = 'sing';
/** Every service stage a task runs (Sing's, Transcribe melody's, the ACE layer's, Add a singer's): the subfolders step files are
 *  served from. "lead" and "repeats" are the folders of Sing tasks run before 2026-11-25 (YuE2), still served. */
export const TASK_FILE_STAGES = [SING_STAGE, 'adlibs', 'transcribe', 'clean', 'ace', 'singer', 'lead', 'repeats', 'speaking', 'build', 'voices', 'soundtrack', 'performance', 'video', 'fx'] as const;
export type TaskFileStage = (typeof TASK_FILE_STAGES)[number];

/** A step's files as the task lists them: "<stage>/<name>" (GET /api/tasks/:id/files/<stage>/<name>). */
function taskStep(stage: TaskFileStage, s: ServiceStep): TaskStep {
  return {
    id: s.id,
    label: s.label,
    state: s.state,
    startedAt: iso(s.started),
    ...(s.finished !== null ? { finishedAt: iso(s.finished) } : {}),
    ...(s.text ? { text: s.text } : {}),
    ...(Object.keys(s.numbers).length > 0 ? { numbers: { ...s.numbers } } : {}),
    ...(s.files.length > 0 ? { files: s.files.map((f) => `${stage}/${f}`) } : {}),
  };
}

/** A plain file name (no folders), as step files are. */
export function isPlainFileName(name: string): boolean {
  return /^[\w][\w.-]*$/u.test(name) && !name.includes('..');
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    timer.unref?.();
    signal.addEventListener('abort', done, { once: true });
  });
}

/** Writes a file whole or not at all: a temporary name in the same folder, then renamed (resume skips files that
 *  exist, so a half-written one must never carry the real name). */
export function writeAtomic(dest: string, data: Buffer): void {
  const tmp = `${dest}.part-${process.pid}`;
  writeFileSync(tmp, data);
  renameSync(tmp, dest);
}

/** What following a service job needs: the service, the task's files folder, the poll interval, the cancel signal. */
export interface JobFollowing {
  readonly client: VocalsClient;
  readonly filesDir: string;
  readonly pollMs: number;
  readonly signal: AbortSignal;
}

/** Polls a service job to its end, copying its steps (`onSteps`) and their files (into <filesDir>/<stage>/); the
 *  job's result file. Cancelled → the job is cancelled too and CancelledError thrown. */
export async function followJob(f: JobFollowing, stage: TaskFileStage, job: string, onSteps: (steps: TaskStep[]) => void): Promise<Buffer> {
  const { client } = f;
  const dir = join(f.filesDir, stage);
  mkdirSync(dir, { recursive: true });
  for (;;) {
    if (f.signal.aborted) {
      await client.cancel(job);
      throw new CancelledError();
    }
    const r = await client.result(job);
    // A name listed by several steps of one job is one file in the job's folder (e.g. a unit's score, listed by
    // each seed's take): fetched once.
    for (const s of r.steps) {
      if (s.state !== 'done') continue;
      for (const name of s.files) {
        if (!isPlainFileName(name)) throw new Error(`the vocal service's step ${s.id} listed a file "${name}" that is not a plain file name`);
        const dest = join(dir, name);
        if (!existsSync(dest)) writeAtomic(dest, await client.file(job, name));
      }
    }
    onSteps(r.steps.map((x) => taskStep(stage, x)));
    if (r.state === 'done') return await client.file(job);
    if (r.state === 'error') throw new ServiceJobError(r.error ?? `the vocal service's ${stage} job failed without saying why`);
    await sleep(f.pollMs, f.signal);
  }
}

/** Runs the Sing task: its result. */
export async function runSing(ctx: SingContext): Promise<SingResult> {
  const { client, input } = ctx;
  const log = new StepLog(ctx, dropOf(input) !== undefined);
  if (ctx.jobs === null) rmSync(ctx.filesDir, { recursive: true, force: true });
  mkdirSync(ctx.filesDir, { recursive: true });

  const plan: SingPlan & { resung?: Resung } = await log.run('plan', async () => {
    const value = ctx.lines !== undefined ? planLines(input, ctx.lines, ctx.singerId) : planSinging(input, ctx.sections);
    return { value, ...describePlan(value) };
  });

  let job: string;
  if (ctx.jobs === null) {
    if (ctx.signal.aborted) throw new CancelledError();
    job = await client.submit(singParams(input, plan, ctx.voice, ctx.takesDir));
    ctx.setJobs({ sing: job });
  } else {
    if (ctx.jobs.sing === undefined) {
      throw new Error('this sing was started by an earlier version of Sing (with YuE2), which cannot be resumed: sing again');
    }
    job = ctx.jobs.sing;
  }
  const file = await followJob(ctx, SING_STAGE, job, (steps) => log.service(steps));
  writeAtomic(join(ctx.filesDir, SING_STAGE, 'sing.json'), file);
  const sung = SingJsonSchema.parse(JSON.parse(file.toString('utf8')));

  const takes = await log.run('store-takes', async () => {
    const value = await storeTakes(ctx, plan, sung.takes);
    return { value, text: `${value.length} takes stored`, numbers: { takes: value.length } };
  });
  const melody = melodyOf(plan);
  const resung = plan.resung !== undefined ? { resung: plan.resung } : {};
  if (dropOf(input) === undefined) return { melody, takes, ...resung };
  // The drop's vocal chops, cut from the chorus as now sung (dropChops.ts).
  const chops = await log.run('chops', async () => {
    if (dropLeadOf(input) === 'synths') return { value: undefined, text: 'no chops: this song\'s drops keep their synth lead (one lead per drop)' };
    const made = await makeDropChops(
      { ffmpegBin: ctx.ffmpegBin, takesDir: ctx.takesDir, filesDir: ctx.filesDir, encode: (src, dest) => encodePatch(ctx.ffmpegBin, src, dest), decodeMono: (src, dest) => decodeMonoWav(ctx.ffmpegBin, src, dest) },
      applySungVocals(input, { melody, takes }, { partial: true, keepWritten: true }),
    );
    return typeof made === 'string' ? { value: undefined, text: `no chops: ${made}` } : { value: made, text: `${made.durationSeconds.toFixed(1)} s of chops from the first drop on` };
  });
  return chops ? { melody, takes, chops, ...resung } : { melody, takes, ...resung };
}

/** The sung melody recorded on apply: every sung section's Vocal lane notes, as written. */
export function melodyOf(plan: SingPlan): SungMelody {
  const sung = Object.fromEntries(plan.sections.map((s) => [s.segment, s.notes.map((n) => ({ ...n, phonemes: [...n.phonemes] }))]));
  for (const r of plan.reuses) {
    const from = sung[r.from];
    if (!from) throw new Error(`melodyOf: ${r.segment} reuses ${r.from}, which is not sung`);
    sung[r.segment] = from.map((n) => ({ ...n, phonemes: [...n.phonemes] }));
  }
  return sung;
}

function describePlan(plan: SingPlan): { text: string; numbers: Record<string, number> } {
  const lines = plan.backings.map((b) => `${b.track} in ${b.segment}${b.shift === 0 ? '' : ` ${b.shift > 0 ? '+' : ''}${b.shift}`}`);
  const what = (s: SingPlan['sections'][number]) =>
    s.lines === undefined ? s.segment : `${s.segment} (line${s.lines.sing.length === 1 ? '' : 's'} ${s.lines.sing.map((k) => k + 1).join(', ')}; the other ${s.lines.kept.length} kept)`;
  return {
    text:
      `SoulX sings ${plan.sections.map(what).join(', ')}` +
      (plan.reuses.length > 0 ? `; ${plan.reuses.map((r) => `${r.segment} as ${r.from}`).join(', ')} (same words and notes: reused)` : '') +
      `; backing vocals: ${lines.length > 0 ? lines.join(', ') : 'none'}`,
    numbers: { sections: plan.sections.length, reused: plan.reuses.length, backingLines: plan.backings.length },
  };
}

/** The sing stage's params (pipeline/sing.py). A lines re-sing's section names the lines it sings and the recordings
 *  it keeps of the others (their stored WAVs, absolute paths in `takesDir`). The song's metre goes with it, explicitly
 *  (`beats_per_bar`: quarter-note beats in a bar, 3 in three-four and six-eight; `time_signature`), so the service counts
 *  its bars. */
export function singParams(song: Song, plan: SingPlan, voice: SingerVoiceFiles, takesDir?: string): Record<string, unknown> {
  const keptFile = (line: TakeLine): string => {
    if (takesDir === undefined) throw new Error('singParams: a lines re-sing needs the takes folder to send its kept lines from');
    const name = /^vocal-take:([0-9a-f]{64}\.wav)$/u.exec(line.uri)?.[1];
    if (name === undefined || name !== `${line.sha256}.wav`) throw new Error(`singParams: the recorded line ${line.index} has the address "${line.uri}", not vocal-take:<its sha256>.wav`);
    const path = join(takesDir, name);
    if (!existsSync(path)) throw new Error(`singParams: the recording of a kept line (${path}) is missing from the takes`);
    return path;
  };
  const ts = timeSignatureOf(song);
  return {
    stage: SING_STAGE,
    bpm: song.bpm,
    beats_per_bar: beatsPerBar(ts),
    time_signature: ts,
    backing_db: BACKING_DB,
    // SoulX's takes are put on the beat only in the tightened-vocal genres (EDM, Bright Pop, Latin since 2026-12-05,
    // Schlager since 2026-12-11)
    tighten: tightenedVocals(song.genre),
    sections: plan.sections.map((s) => ({
      segment: s.segment,
      section_bars: s.sectionBars,
      rest_after_beats: s.restAfter,
      notes: s.notes,
      line_of_note: lineOfNote(ts, s.segment, s.notes),
      ...(s.lines !== undefined
        ? {
            sing_lines: s.lines.sing,
            kept_lines: s.lines.kept.map((k) => ({ index: k.index, file: keptFile(k.line), start_sample: k.line.startSample })),
            // a part of a sung line kept as recorded: the recording between the cuts (the rests around it, beats)
            kept_parts: s.lines.parts.map((k) => ({ index: k.index, file: keptFile(k.from), start_sample: k.from.startSample, cut_before: k.cutBefore, cut_after: k.cutAfter })),
          }
        : {}),
    })),
    backings: plan.backings.map((b) => ({ track: b.track, segment: b.segment, notes: b.notes })),
    voice: { audio: voice.audio, meta: voice.meta },
    formant_semitones: voice.formantSemitones,
  };
}

/** Each note's sung line (song-schema sungLines, the rule the vocals service checks it against), for notes in time
 *  order (the service's order). */
export function lineOfNote(ts: TimeSignature, segment: string, notes: readonly SungNote[]): number[] {
  notes.forEach((n, i) => {
    if (i > 0 && n.start < notes[i - 1]!.start) throw new Error(`lineOfNote: the notes of ${segment} are not in time order (note ${i + 1} at beat ${n.start})`);
  });
  const out = new Array<number>(notes.length);
  sungLines(notes, ts).forEach((group, k) => group.forEach((i) => (out[i] = k)));
  return out;
}

/** A section's lines as sung (`plan`'s notes grouped by sungLines): range, the fingerprint staleLines recomputes
 *  (lineFingerprint over the line's notes) and what each is fitted against (`fitTo`: the next line's first note, or for
 *  the last line the next sung note after the section, `restAfter`). A kept line of a lines re-sing keeps what it was
 *  fitted against when it was sung (its recording is that one). */
export function sungLinesOf(ts: TimeSignature, section: SingPlan['sections'][number], lyricStarts: readonly number[]): { startBeat: number; endBeat: number; fingerprint: string; fitTo: number | null; parts: TakeLinePart[] }[] {
  const { notes } = section;
  const after = section.restAfter === null ? null : section.sectionBars * beatsPerBar(ts) + section.restAfter;
  return sungLines(notes, ts).map((group, g, all) => {
    const own = group.map((i) => notes[i]!);
    const next = all[g + 1];
    const last = own.at(-1)!;
    const kept = section.lines?.kept.find((k) => k.index === g);
    const fitTo = kept !== undefined ? kept.line.fitTo : next !== undefined ? notes[next[0]!]!.start : after;
    // its parts (linePartsOf), each with its room: the next part's first note, the last one the line's; a part kept as
    // recorded keeps the room it was sung with
    const split = linePartsOf(own, lyricStarts);
    const parts = split.map((p, j) => {
      const notesOf = p.map((i) => own[i]!);
      const end = notesOf.at(-1)!;
      const range = { startBeat: notesOf[0]!.start, endBeat: end.start + end.duration };
      const keptPart = section.lines?.parts.find((k) => k.index === g && Math.abs(k.startBeat - range.startBeat) < 1e-6 && Math.abs(k.endBeat - range.endBeat) < 1e-6);
      const room = keptPart !== undefined ? keptPart.fitTo : split[j + 1] !== undefined ? own[split[j + 1]![0]!]!.start : fitTo;
      return { ...range, fingerprint: lineFingerprint(notesOf), fitTo: room };
    });
    return { startBeat: own[0]!.start, endBeat: last.start + last.duration, fingerprint: lineFingerprint(own), fitTo, parts };
  });
}

/** Length of a WAV file in seconds (from its fmt and data chunks). */
export function wavSeconds(buf: Buffer, name: string): number {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`${name} is not a WAV file`);
  let blockAlign: number | undefined;
  let rate: number | undefined;
  for (let at = 12; at + 8 <= buf.length; ) {
    const id = buf.toString('ascii', at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    if (id === 'fmt ') {
      rate = buf.readUInt32LE(at + 12);
      blockAlign = buf.readUInt16LE(at + 20);
    } else if (id === 'data') {
      if (rate === undefined || blockAlign === undefined || blockAlign === 0) throw new Error(`${name}: its data comes before its format`);
      return size / blockAlign / rate;
    }
    at += 8 + size + (size % 2);
  }
  throw new Error(`${name} has no audio data`);
}

/**
 * The lead's loudness as stored (EBU R128 integrated, over all lead takes of a song together), the level of the
 * owner-approved demo (2026-11-25: its lead track measured -16.8 LUFS). It matters for more than level: the vocal
 * sends (reverb, delay) are fed before the vocals bus's compressor, so a hotter take is pulled down by the compressor
 * while its reverb is not; takes 6 dB hotter than the demo sounded too wet and no louder. One gain for every take of
 * the song (backings too), so the takes keep their levels to each other.
 * LEAD_TAKE_LUFS itself is in @casperaki/song-schema/vocal-take-input (imported above), so playback can use it too.
 */

/** Every take starts this much later than SoulX placed it: in the mix the vocal measured about 6 ms ahead of the
 *  backing (onset cross-correlation, Tangerine Sidewalk and the approved demo, 2026-11-25), the backing's drum and
 *  instrument samples sounding a few ms after their grid time. Defined in @casperaki/song-schema/vocal-fx-moments (the
 *  web app's vocal-fx menu needs it too). */
export { TAKE_DELAY_MS };

/** A take's WAV encoded as Ogg Vorbis, `gainDb` louder (or quieter) and TAKE_DELAY_MS later. */
export function encodeTake(ffmpegBin: string, src: string, dest: string, gainDb: number): Promise<void> {
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-af', `adelay=${TAKE_DELAY_MS}:all=1,volume=${gainDb.toFixed(2)}dB`, '-c:a', 'libvorbis', '-q:a', '6', '-f', 'ogg', dest];
  return new Promise((resolve, reject) => {
    execFile(ffmpegBin, args, (err, _out, stderr) => {
      if (err) reject(new Error(`ffmpeg could not encode ${src}: ${stderr.trim() || err.message}`));
      else resolve();
    });
  });
}

/** A vocal FX patch's WAV (apps/models/services/vocals/pipeline/fx.py) encoded as a take is stored: Ogg Vorbis q6,
 *  44.1 kHz stereo, with no delay and no gain (the patch was made from the stored take, which carries both). */
/** A take decoded to a mono 44.1 kHz 16-bit WAV (the drop chops' source; dropChops.ts). */
export function decodeMonoWav(ffmpegBin: string, src: string, dest: string): Promise<void> {
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le', '-f', 'wav', dest];
  return new Promise((resolve, reject) => {
    execFile(ffmpegBin, args, (err, _out, stderr) => {
      if (err) reject(new Error(`ffmpeg could not decode ${src}: ${stderr.trim() || err.message}`));
      else resolve();
    });
  });
}

export function encodePatch(ffmpegBin: string, src: string, dest: string): Promise<void> {
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-ar', '44100', '-ac', '2', '-c:a', 'libvorbis', '-q:a', '6', '-f', 'ogg', dest];
  return new Promise((resolve, reject) => {
    execFile(ffmpegBin, args, (err, _out, stderr) => {
      if (err) reject(new Error(`ffmpeg could not encode ${src}: ${stderr.trim() || err.message}`));
      else resolve();
    });
  });
}

/** Every take of the sing stage encoded and stored as <sha256>.ogg; every sung section must have its lead take and
 *  every backing line its take. */
async function storeTakes(ctx: SingContext, plan: SingPlan, sung: readonly SungFile[]): Promise<SungTake[]> {
  const wanted = [...plan.sections.map((s) => `${s.segment}/Vocal`), ...plan.backings.map((b) => `${b.segment}/${b.track}`)];
  const got = sung.map((t) => `${t.segment}/${t.track}`);
  const missing = wanted.filter((w) => !got.includes(w));
  if (missing.length > 0) throw new Error(`the vocal service's sing.json has no take for ${missing.join(', ')}`);
  const extra = got.filter((g) => !wanted.includes(g));
  if (extra.length > 0) throw new Error(`the vocal service's sing.json has takes nobody asked for: ${extra.join(', ')}`);

  mkdirSync(ctx.takesDir, { recursive: true });
  const fileOf = (f: string) => join(ctx.filesDir, SING_STAGE, f);
  for (const t of sung) {
    for (const f of [t.file, ...Object.values(t.variants).filter((v): v is string => v !== undefined)]) {
      if (!existsSync(fileOf(f))) throw new Error(`the take ${f} (${t.track} in ${t.segment}) was not among the files the vocal service's steps made`);
    }
  }
  // A full sing: one gain for every take, measured on the lead takes. A lines re-sing: each section's takes at the
  // gain its take was stored with (Sing never changes the mix), no new measurement.
  const relined = plan.sections.filter((s) => s.lines !== undefined);
  if (relined.length > 0 && relined.length !== plan.sections.length) throw new Error('storeTakes: a plan with a lines re-sing for some sections and not others');
  const gainOf: (segment: string) => number =
    relined.length > 0
      ? (segment) => {
          const s = plan.sections.find((x) => x.segment === segment);
          if (s?.lines === undefined) throw new Error(`storeTakes: ${segment} is not a section of this lines re-sing`);
          return s.lines.gainDb;
        }
      : await (async () => {
          const leads = sung.filter((t) => t.track === 'Vocal');
          const gainDb = LEAD_TAKE_LUFS - (await integratedLoudnessOf(ctx.ffmpegBin, leads.map((t) => fileOf(t.file)), "the song's lead takes"));
          return () => gainDb;
        })();
  /** One file stored as <sha256>.ogg with its section's lead gain (every version of a take gets the same). */
  const store = async (f: string, gainDb: number): Promise<{ sha256: string; durationSeconds: number }> => {
    if (ctx.signal.aborted) throw new CancelledError();
    const src = fileOf(f);
    const durationSeconds = wavSeconds(readFileSync(src), f);
    const tmp = join(ctx.takesDir, `.${ctx.taskId}-${SING_STAGE}-${f}.ogg`);
    await encodeTake(ctx.ffmpegBin, src, tmp, gainDb);
    const sha256 = createHash('sha256').update(readFileSync(tmp)).digest('hex');
    const dest = join(ctx.takesDir, `${sha256}.ogg`);
    if (existsSync(dest)) unlinkSync(tmp);
    else renameSync(tmp, dest);
    return { sha256, durationSeconds };
  };
  /** A lead take's lines: each line's WAV stored as it is (a byte-for-byte copy, <sha256>.wav: float samples, placed
   *  again sample for sample by a lines re-sing), recorded with its range and fingerprint as sung. */
  const storeLines = (t: SungFile): TakeLine[] => {
    const section = plan.sections.find((s) => s.segment === t.segment);
    if (section === undefined) throw new Error(`the vocal service's sing.json has a lead take for ${t.segment}, which was not sung`);
    if (t.lines === undefined) throw new Error(`the vocal service's lead take of ${t.segment} has no lines`);
    const sungAs = sungLinesOf(timeSignatureOf(ctx.input), section, lyricLineStartsOf(ctx.input, section.segment));
    const indexes = t.lines.map((l) => l.index);
    if (indexes.join(',') !== sungAs.map((_, k) => k).join(',')) {
      throw new Error(`the vocal service's lead take of ${t.segment} has lines ${indexes.join(', ')}, but ${t.segment} is sung in ${sungAs.length} lines (0 to ${sungAs.length - 1})`);
    }
    return t.lines.map((l) => {
      if (ctx.signal.aborted) throw new CancelledError();
      const src = fileOf(l.file);
      if (!existsSync(src)) throw new Error(`the line ${l.file} (line ${l.index} of ${t.segment}) was not among the files the vocal service's steps made`);
      const sha256 = createHash('sha256').update(readFileSync(src)).digest('hex');
      const dest = join(ctx.takesDir, `${sha256}.wav`);
      if (!existsSync(dest)) {
        const tmp = join(ctx.takesDir, `.${ctx.taskId}-${SING_STAGE}-${l.file}`);
        copyFileSync(src, tmp);
        renameSync(tmp, dest);
      }
      return { index: l.index, ...sungAs[l.index]!, uri: `vocal-take:${sha256}.wav`, sha256, startSample: l.start_sample, sampleRate: l.sample_rate };
    });
  };
  const takes: SungTake[] = [];
  for (const t of sung) {
    if (t.track !== 'Vocal' && t.lines !== undefined) throw new Error(`the vocal service's take of ${t.track} in ${t.segment} has lines, but only lead takes have`);
    const lines = t.track === 'Vocal' ? storeLines(t) : undefined;
    const gainDb = gainOf(t.segment);
    const main = await store(t.file, gainDb);
    const variants: NonNullable<SungTake['variants']> = {};
    for (const k of TAKE_VARIANTS) {
      const f = t.variants[k];
      if (f !== undefined) variants[k] = await store(f, gainDb);
    }
    takes.push({
      segment: t.segment, track: t.track, kind: TAKE_KIND, ...main, ...MODEL,
      ...(Object.keys(variants).length > 0 ? { variants } : {}),
      ...(t.leadInBeats !== undefined ? { leadInBeats: t.leadInBeats } : {}),
      // the lead's lines, and the gain every take of this sing was stored with (a lines re-sing stores at the same)
      ...(lines !== undefined ? { lines, gainDb, singerId: ctx.singerId } : {}),
    });
  }
  // Sections sung exactly as an earlier one get its takes (the same files, lines, gain and singer).
  for (const r of plan.reuses) {
    const from = takes.filter((t) => t.segment === r.from);
    if (from.length === 0) throw new Error(`${r.segment} reuses the takes of ${r.from}, which has none`);
    for (const t of from) takes.push({ ...t, segment: r.segment });
  }
  return takes;
}

/**
 * Throws SongChangedError when the song changed under a sung section between the task's start (`input`) and now
 * (`current`): the tempo, or any sung section's bars, chords or vocal lanes (the take fingerprint of every sung
 * section × vocal track), or a sung section gone.
 */
export function checkUnchanged(input: Song, current: Song, result: SingResult): void {
  if (input.bpm !== current.bpm) throw new SongChangedError(`the tempo changed from ${input.bpm} to ${current.bpm} bpm`);
  const segments = [...new Set([...Object.keys(result.melody), ...result.takes.map((t) => t.segment)])];
  const vocal = (song: Song) => song.instrumentDefinitions.filter((d) => d.instrumentGroup === 'Vocal').map((d) => d.name);
  const tracks = [...new Set([...vocal(input), ...vocal(current), ...result.takes.map((t) => t.track)])];
  for (const segment of segments) {
    if (!current.songStructure.some((s) => s.name === segment) || !current.arrangement[segment]) throw new SongChangedError(`the section ${segment} is gone`);
    for (const track of tracks) {
      if (vocalTakeFingerprint(input, segment, track) !== vocalTakeFingerprint(current, segment, track)) {
        throw new SongChangedError(`${track} in ${segment} changed`);
      }
    }
  }
}
