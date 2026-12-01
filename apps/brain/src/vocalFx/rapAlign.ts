// Add vocal FX on rap (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R1): before the moments are chosen, every rap
// take that plays and has no words yet (rapWords) is sent with the lines it was rapped from (rapLines: what its audio
// says, even when the song's rap lyrics were edited since; a take rapped before takes kept them is sent the song's
// lyrics of today, and the step says so) to the vocals service's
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
import { artifactOutput, isTakeFresh, type AIArtifact, type Song } from '@casperaki/song-schema';

import { sectionLabel } from '../ace/aceLayerTask.js';
import { CancelledError, followJob } from '../sing/singTask.js';
import { decodeToWav } from '../sing/transcribeTask.js';
import { JobLostError, type VocalsClient } from '../sing/vocalsClient.js';
import type { TaskJobs } from '../store.js';

/** Whether a rap take plays: on a rap track, not muted, and fresh (rapped over the section as it is now: isTakeFresh),
 *  as the engine adapter and the web tell it. The one test for alignment, choosing and whether a run has a take. */
export const isRapTakePlaying = (song: Song, a: AIArtifact): boolean => isRapClip(a) && a.muted !== true && isTakeFresh(song, a);

/** The rap takes that play (isRapTakePlaying), in the song's order of artifacts. */
export function playingRapTakes(song: Song): AIArtifact[] {
  return song.aiArtifacts.filter((a) => isRapTakePlaying(song, a));
}

/** Why a rap take is not lined up when its section has no rap lyrics in the song (and the take kept none). */
export const NO_RAP_LYRICS = 'the song has no rap lyrics for this section';
/** The step's note on a take whose section's rap lyrics were edited after it was rapped: it is lined up against the
 *  lines it was rapped from (rapLines), which are what its audio says. */
export const RAP_LYRICS_EDITED = "the rap lyrics were changed after rapping; lined up against the lines it was rapped from";
/** The step's note on a take rapped before takes kept their lines (owner's ruling, fix round 1): it is lined up against
 *  the song's rap lyrics as they are now. */
export const RAP_LINES_NOT_KEPT = "rapped before lyrics were kept with the take; lined up against today's lyrics";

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
  const playing = playingRapTakes(song);
  const sections = new Set<string>();
  for (const take of playing) {
    const segment = segmentOf(take);
    if (sections.has(segment)) throw new Error(`Add vocal FX: ${segment} has more than one playing rap take`);
    sections.add(segment);
  }
  const todo = playing.filter((a) => a.rapWords === undefined);
  if (todo.length === 0) return { step: { aligned: [], text: 'every rap take is lined up already' }, job: undefined };
  const lyrics = rapLyricsOf(song);
  const refused: { segment: string; why: string }[] = [];
  const notes: { segment: string; note: string }[] = [];
  const send: { take: AIArtifact; segment: string; lines: string[] }[] = [];
  for (const take of todo) {
    const segment = segmentOf(take);
    const now = lyrics[segment];
    // the take's own lines are what its audio says; a take rapped before they were kept is lined up against today's
    if (take.rapLines !== undefined) {
      if (now === undefined || JSON.stringify(now) !== JSON.stringify(take.rapLines)) notes.push({ segment, note: RAP_LYRICS_EDITED });
      send.push({ take, segment, lines: take.rapLines });
    } else if (now === undefined) refused.push({ segment, why: NO_RAP_LYRICS });
    else {
      notes.push({ segment, note: RAP_LINES_NOT_KEPT });
      send.push({ take, segment, lines: now });
    }
  }

  const aligned: RapAlignment[] = [];
  let job: string | undefined;
  if (send.length > 0) {
    job = ctx.jobs?.rapAlign;
    if (job === undefined) {
      const sections = [];
      for (const [i, s] of send.entries()) {
        if (ctx.signal.aborted) throw new CancelledError();
        const src = join(ctx.takesDir, `${artifactOutput(s.take).sha256}.ogg`);
        if (!existsSync(src)) throw new Error(`the rap take of ${s.segment} (${artifactOutput(s.take).sha256}.ogg) is missing from the takes`);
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
      const heard = new Set(sec.words.map((w) => w.line));
      const lost = s.lines.findIndex((_, i) => !heard.has(i));
      if (lost >= 0) throw new Error(`the vocal service gave no word on line ${lost + 1} of ${sec.segment} ("${s.lines[lost]!}")`);
      aligned.push(
        RapAlignmentSchema.parse({
          segment: sec.segment,
          takeSha256: artifactOutput(s.take).sha256,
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
    ...notes.map((n) => `${sectionLabel(n.segment)}: ${n.note}`),
    ...(refused.length ? [`refused: ${refused.map((r) => `${sectionLabel(r.segment)}: ${r.why}`).join('; ')}`] : []),
  ].join('; ');
  return { step: RapStepSchema.parse({ aligned, text }), job };
}
