// Add vocal FX on rap (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R1): before the moments are chosen, every rap
// take that plays and has no words yet (rapWords) is sent with its section's rap lyrics to the vocals service's
// rap_align stage (apps/models/services/vocals/pipeline/rap_align.py), which force-aligns the words to the audio. The
// words go into the task's result (VocalFxResult.rapWords) and from there onto the takes (withRapWords).
//
// Words belong to a take's audio: the Rap task makes a take again as a new artifact (applyAceLayer replaces the
// section's clips; the id carries the new audio hash) without words, so it is lined up again on the next run, and a
// result aligned to a take the song no longer has does not go in (vocalFxInto: RAP_CHANGED).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { isRapClip, rapLyricsOf, RapAlignmentSchema, type RapAlignment } from '@casperaki/arrangement';
import type { AIArtifact, Song } from '@casperaki/song-schema';

import { sectionLabel } from '../ace/aceLayerTask.js';
import { CancelledError, followJob } from '../sing/singTask.js';
import { decodeToWav } from '../sing/transcribeTask.js';
import { JobLostError, type VocalsClient } from '../sing/vocalsClient.js';
import type { TaskJobs } from '../store.js';

/** The rap takes that play (on a rap track, not muted), in the song's order of artifacts. */
export function playingRapTakes(song: Song): AIArtifact[] {
  return song.aiArtifacts.filter((a) => isRapClip(a) && a.muted !== true);
}

/** Why a rap take is not lined up when its section has no rap lyrics in the song. */
export const NO_RAP_LYRICS = 'the song has no rap lyrics for this section';

/** rap_align.json of the service's rap_align stage (rap_align.py run). */
const RapAlignJsonSchema = z
  .object({
    sections: z.array(
      z
        .object({
          segment: z.string().min(1),
          words: z
            .array(z.object({ text: z.string().min(1), line: z.number().int().nonnegative(), start_s: z.number().finite(), end_s: z.number().finite(), score: z.number().finite() }).strict())
            .min(1),
        })
        .strict(),
    ),
    refused: z.array(z.object({ segment: z.string().min(1), why: z.string().min(1) }).strict()),
  })
  .strict();

/** The alignment step's outcome, kept in the task's moments.json: the takes lined up, and the step's text. */
export const RapStepSchema = z.object({ aligned: z.array(RapAlignmentSchema), text: z.string().min(1) }).strict();
export type RapStep = z.infer<typeof RapStepSchema>;

export interface RapAlignContext {
  readonly input: Song;
  readonly client: VocalsClient;
  readonly takesDir: string;
  readonly filesDir: string;
  readonly ffmpegBin: string;
  readonly pollMs: number;
  readonly signal: AbortSignal;
  /** The jobs recorded before a restart: a rapAlign job is followed, not sent again. */
  readonly jobs: TaskJobs | null;
  readonly setJobs: (jobs: TaskJobs) => void;
}

const segmentOf = (a: AIArtifact): string => {
  if (a.attachedTo.scope !== 'segment') throw new Error(`Add vocal FX: the rap take "${a.id}" is not attached to a section`);
  return a.attachedTo.segment;
};

/** Lines up every playing rap take without words: the takes lined up (a section refused is named in the text, and
 *  gets no words: no partial alignment), and the job sent, if any (to record with the fx stage's). */
export async function alignRapTakes(ctx: RapAlignContext): Promise<{ step: RapStep; job: string | undefined }> {
  const song = ctx.input;
  const todo = playingRapTakes(song).filter((a) => a.rapWords === undefined);
  if (todo.length === 0) return { step: { aligned: [], text: 'every rap take is lined up already' }, job: undefined };
  const lyrics = rapLyricsOf(song);
  const refused: { segment: string; why: string }[] = [];
  const send: { take: AIArtifact; segment: string; lines: string[] }[] = [];
  for (const take of todo) {
    const segment = segmentOf(take);
    if (send.some((s) => s.segment === segment)) throw new Error(`Add vocal FX: ${segment} has more than one playing rap take`);
    const lines = lyrics[segment];
    if (lines === undefined) refused.push({ segment, why: NO_RAP_LYRICS });
    else send.push({ take, segment, lines });
  }

  const aligned: RapAlignment[] = [];
  let job: string | undefined;
  if (send.length > 0) {
    job = ctx.jobs?.rapAlign;
    if (job === undefined) {
      const sections = [];
      for (const [i, s] of send.entries()) {
        if (ctx.signal.aborted) throw new CancelledError();
        const src = join(ctx.takesDir, `${s.take.output.sha256}.ogg`);
        if (!existsSync(src)) throw new Error(`the rap take of ${s.segment} (${s.take.output.sha256}.ogg) is missing from the takes`);
        const wav = join(ctx.filesDir, `rap-${i}.wav`);
        await decodeToWav(ctx.ffmpegBin, src, wav, 1);
        sections.push({ segment: s.segment, audio: readFileSync(wav).toString('base64'), lines: s.lines });
      }
      if (ctx.signal.aborted) throw new CancelledError();
      job = await ctx.client.submit({ stage: 'rap_align', sections });
      ctx.setJobs({ rapAlign: job });
    }
    let file: Buffer;
    try {
      // the service's own steps stay inside this one step
      file = await followJob({ client: ctx.client, filesDir: ctx.filesDir, pollMs: ctx.pollMs, signal: ctx.signal }, 'rap_align', job, () => undefined);
    } catch (err) {
      if (err instanceof JobLostError) throw new Error('the vocal service lost the job: run Add vocal FX again');
      throw err;
    }
    const json = RapAlignJsonSchema.parse(JSON.parse(file.toString('utf8')));
    const answered = new Set<string>();
    const answer = (segment: string) => {
      if (!send.some((s) => s.segment === segment)) throw new Error(`the vocal service's rap_align.json names a section "${segment}" that was not sent`);
      if (answered.has(segment)) throw new Error(`the vocal service's rap_align.json names the section "${segment}" more than once`);
      answered.add(segment);
    };
    for (const sec of json.sections) {
      answer(sec.segment);
      const s = send.find((x) => x.segment === sec.segment)!;
      const far = sec.words.find((w) => w.line >= s.lines.length);
      if (far) throw new Error(`the vocal service put the word "${far.text}" on line ${far.line + 1} of ${sec.segment}, which has ${s.lines.length} rap lines`);
      aligned.push(
        RapAlignmentSchema.parse({
          segment: sec.segment,
          takeSha256: s.take.output.sha256,
          words: sec.words.map((w) => ({ text: w.text, startSec: w.start_s, endSec: w.end_s, line: w.line })),
        }),
      );
    }
    for (const r of json.refused) {
      answer(r.segment);
      refused.push(r);
    }
    const missing = send.filter((s) => !answered.has(s.segment)).map((s) => s.segment);
    if (missing.length) throw new Error(`the vocal service neither lined up nor refused ${missing.join(', ')}`);
  }

  const text = [
    `${aligned.length} of ${todo.length} rap takes lined up${aligned.length ? `: ${aligned.map((a) => `${sectionLabel(a.segment)}: ${a.words.length} words`).join(', ')}` : ''}`,
    ...(refused.length ? [`refused: ${refused.map((r) => `${sectionLabel(r.segment)}: ${r.why}`).join('; ')}`] : []),
  ].join('; ');
  return { step: RapStepSchema.parse({ aligned, text }), job };
}
