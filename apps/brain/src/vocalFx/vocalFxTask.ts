// Add vocal FX (docs/superpowers/specs/2026-11-29-vocal-fx-design.md §5): word-painting effects on the sung lead.
// The moments are chosen on the sections whose lead take plays (the melody's rules and a language model reading the
// lyrics: moments.ts, cues.ts), sent with the takes to the vocals service's fx stage
// (apps/models/services/vocals/pipeline/fx.py), and the patches it renders are stored as takes
// (<takes dir>/<sha256>.ogg). The result becomes the song's vocal-fx artifacts (applyVocalFx) while the takes the
// patches were made from are still the song's.
//
// Steps: moments (chosen, and what was left out and why), the service's own steps, store (the patches stored).
// The language model's answer cannot be repeated, so the chosen moments are written to <files>/moments.json before the
// service job is submitted; a task resumed after a restart reads them back instead of choosing again.

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { applyVocalFx, generatorParams, hasChorusLift, vocalFxRejectedOf, VocalFxResultSchema, type VocalFxPatch, type VocalFxResult } from '@casperaki/arrangement';
import { beatsPerBar, FX_XFADE_SEC, isOldStutter, isTakeFresh, sectionStartSec, vocalFxTakeOf, Sha256Schema, VOCAL_FX_EFFECTS, VOCAL_FX_MODE, vocalFxAlternativesOf, vocalFxOf, timeSignatureOf, type AIArtifact, type Song, type VocalFxEffect } from '@casperaki/song-schema';

import { sectionLabel } from '../ace/aceLayerTask.js';
import type { ChatModel } from '../llm/chatModel.js';
import { CancelledError, encodePatch, ResungSchema, type Resung, ServiceJobError, followJob, isPlainFileName, SongChangedError, TAKE_DELAY_MS, wavSeconds, writeAtomic } from '../sing/singTask.js';
import { decodeToWav } from '../sing/transcribeTask.js';
import { JobLostError, type VocalsClient } from '../sing/vocalsClient.js';
import type { TaskJobs, TaskStep } from '../store.js';
import { lyricCues } from './cues.js';
import {
  checkPlaced,
  chooseMoments,
  copyMoments,
  existingMoments,
  fixedMoment,
  GAP_EFFECTS,
  gapParams,
  hardTuneEnd,
  isOlderVersionFx,
  lineWords,
  linesOf,
  vocalFxLimits,
  melodyCandidates,
  momentsOnWords,
  momentWords,
  placeOf,
  SUGGESTED_EFFECTS,
  extent,
  fitsMelody,
  echoWordsThatFit,
  tickMoments,
  VocalFxPlaceSchema,
  type Candidate,
  type ChosenMoment,
  type FixedMoment,
  type Line,
  type PlaceMoment,
} from './moments.js';

/** The message an Add vocal FX result fails with when a take it was made from was sung again. */
export const VOCAL_FX_CHANGED = 'The vocal was sung again while effects were added: run Add vocal FX again';
/** Why a section has no take to add effects to. */
export const NO_TAKES = 'Sing the lead vocal first: Add vocal FX needs a sung take';

/** Appended to a failure of the fx stage that depends on the take's audio: another run chooses other moments. */
export const FRESH_CHOICE = 'Run Add vocal FX again for a fresh choice of moments.';

/** The failure with FRESH_CHOICE after it, as its own sentence: a full stop first where the message has no closing
 *  punctuation. */
export function freshChoice(message: string): string {
  const text = message.trimEnd();
  return `${text}${/[.!?]$/u.test(text) ? '' : '.'} ${FRESH_CHOICE}`;
}
/** The fx stage's failures that depend on the audio (fx.py run): an effect failing on one moment ("fx: m3 (tape_stop,
 *  ..."), or no moment placed at all. Its other failures (bad params, an unreadable take) would fail again. */
const AUDIO_FAILURE = /^fx: (m\d+ \(|no moment could be placed)/u;

/** The fx stage's names of the effects (fx.py EFFECTS). */
const SERVICE_EFFECT: Record<VocalFxEffect, string> = {
  hardTune: 'hard_tune',
  delayThrow: 'delay_throw',
  stutter: 'stutter',
  telephone: 'telephone',
  underwater: 'underwater',
  reverseSwell: 'reverse_swell',
  tapeStop: 'tape_stop',
  wordStutter: 'word_stutter',
  echo: 'echo',
  reverbThrow: 'reverb_throw',
  syllableDelay: 'syllable_delay',
  reverbBloom: 'reverb_bloom',
};

function serviceEffect(effect: VocalFxEffect): string {
  return SERVICE_EFFECT[effect];
}

/** A placed moment (owner 2026-11-29): the shared schema (@casperaki/song-schema/vocal-fx-moments). */
export { VocalFxPlaceSchema };
export type VocalFxPlace = PlaceMoment;

/** The task's options: none for a run that suggests on the whole song, `place` for one that renders exactly the moments
 *  placed, `within` for one that suggests only on these lines (the re-sung lines of a lines re-sing: every other effect
 *  of the song stays exactly as it is). `afterResing` (with `place`): the run that renders a lines re-sing's effects
 *  again (effectsAfterResing), with the re-sung lines; in a genre whose effects are added at once, applying it starts a
 *  `within` run on them, as Sing's automatic run. */
export const VocalFxOptionsSchema = z
  .object({
    place: z.array(VocalFxPlaceSchema).min(1, 'place at least one moment').optional(),
    afterResing: ResungSchema.min(1).optional(),
    within: ResungSchema.min(1).optional(),
  })
  .strict()
  .refine((o) => (o.place === undefined) !== (o.within === undefined), 'a run either places moments or suggests within lines')
  .refine((o) => o.afterResing === undefined || o.place !== undefined, 'only a run that places moments renders a re-sing\'s effects again')
  .refine((o) => o.place === undefined || new Set(o.place.flatMap((p) => (p.replaces ? [p.replaces] : []))).size === o.place.filter((p) => p.replaces).length, 'an effect may be rendered again only once per run');
export type VocalFxOptions = z.infer<typeof VocalFxOptionsSchema>;

/** Errors (for a 400) naming a placed moment the song cannot have: a section with no sung line of that index, notes
 *  past the line's, or a `replaces` id that is not a vocal-fx artifact of the song, or one that may not be rendered
 *  again (only an effect made by an older version, or one whose take was sung again: a lines re-sing). Whether it fits
 *  is the task's check (checkPlaced). */
export function placeInputProblem(song: Song, place: readonly VocalFxPlace[]): string | null {
  const lines = linesOf(song);
  for (const p of place) {
    const line = lines.find((l) => l.segment === p.segment && l.index === p.line);
    if (!line) return `${sectionLabel(p.segment)} has no sung line ${p.line + 1}`;
    if (p.firstNote > p.lastNote || p.lastNote >= line.notes.length) return `${sectionLabel(p.segment)} line ${p.line + 1} has notes 0-${line.notes.length - 1}, not ${p.firstNote}-${p.lastNote}`;
    if (p.replaces !== undefined) {
      const old = vocalFxOf(song).find((a) => a.id === p.replaces);
      if (!old?.vocalFx) return `"${p.replaces}" is not a vocal effect of the song`;
      if (old.attachedTo.scope !== 'segment' || old.attachedTo.segment !== p.segment || old.vocalFx.effect !== p.effect) return `"${p.replaces}" is not a ${p.effect} in ${sectionLabel(p.segment)}, so this cannot render it again`;
      if (!isOlderVersionFx(old.vocalFx) && vocalFxTakeOf(song, old) !== undefined) {
        return `"${p.replaces}" was made by the current version on a take that is still the song's: only an older one, or one whose take was sung again, is rendered again`;
      }
    }
  }
  return null;
}

export interface VocalFxContext {
  /** The song as it was when the task started. */
  readonly input: Song;
  /** The task's options (undefined: a run that suggests). */
  readonly options?: VocalFxOptions | undefined;
  /** The language model that reads the lyrics for effect cues (a run on placed moments asks none: undefined). */
  readonly model: ChatModel | undefined;
  /** The song's title (the model is told it). */
  readonly title: string;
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

/**
 * What becomes of the vocal effects of the sections a lines re-sing sang again (docs/superpowers/specs/2026-12-11-line-takes-design.md,
 * "Re-singing lines"), on the song with the new takes in (`resung`: the re-sung sections and the beat ranges of their
 * re-sung lines). Every effect there was cut from the old take, so each is either rendered again from the new take in
 * its place (`place`: the same section, line, notes and effect, replacing it) or dropped (`drop`: its id):
 * - on a line not sung again: rendered again when it plays or is approved; an unticked suggestion is dropped (a placed
 *   effect arrives approved and ticked, so rendering it again would switch it on);
 * - on a line sung again: rendered again when approved and its words are still sung there, else dropped (the genres
 *   whose effects are added at once choose again afterwards, as after Sing);
 * - an old stutter (it never plays) and a retired effect (it is no longer rendered) are dropped.
 * Effects whose take is not one of the old takes of these sections (another section's) are left alone.
 */
export function effectsAfterResing(song: Song, resung: Resung): { place: VocalFxPlace[]; drop: string[] } {
  const sections = new Set(resung.map((r) => r.segment));
  const lines = linesOf(song);
  const place: VocalFxPlace[] = [];
  const drop: string[] = [];
  const EPS = 1e-6;
  /** How far before or after its line an effect's patch may start (a reverse swell's SWELL_BEATS before its word). */
  const SLACK_BEATS = 2;
  const lineOfMoment = (m: Candidate): Line => {
    const line = lines.find((l) => l.segment === m.segment && l.index === m.line);
    if (line === undefined) throw new Error(`effectsAfterResing: ${m.segment} has no sung line ${m.line}`);
    return line;
  };
  for (const a of vocalFxOf(song)) {
    if (a.attachedTo.scope !== 'segment') throw new Error(`effectsAfterResing: the vocal-fx artifact "${a.id}" is not attached to a section`);
    const segment = a.attachedTo.segment;
    if (!sections.has(segment)) continue;
    const fx = a.vocalFx;
    if (fx === undefined) throw new Error(`effectsAfterResing: the vocal-fx artifact "${a.id}" has no vocalFx`);
    // made from the section's new take (the re-sing's own effects, none yet): not this run's to touch
    if (vocalFxTakeOf(song, a) !== undefined) continue;
    if (isOldStutter(fx) || !SUGGESTED_EFFECTS.includes(fx.effect)) {
      drop.push(a.id);
      continue;
    }
    const ranges = resung.filter((r) => r.segment === segment);
    let moment: FixedMoment | undefined;
    if (momentsOnWords(segment, fx.effect, fx.words, lines, '').length > 0) moment = fixedMoment({ id: a.id, segment, ...fx }, lines, song.bpm);
    else {
      // its words are no longer sung there: only a re-sung line's words may have changed (every other line of the
      // section is as it was sung). Its patch (score beats, within SLACK_BEATS of its words: a swell or a lead-in starts
      // before its word, an echo rings in the gap after its line) must reach a re-sung line: one placed when the
      // section's words were one long line spans several lines now (owner's song 2026-12-12: a hard tune over the
      // whole verse, re-singing lines 2–4). Anywhere else fixedMoment's error names the effect whose words are gone.
      const from = ((fx.startSec - TAKE_DELAY_MS / 1000) * song.bpm) / 60;
      const to = ((fx.endSec - TAKE_DELAY_MS / 1000) * song.bpm) / 60;
      if (!ranges.some((r) => from < r.endBeat + SLACK_BEATS - EPS && to > r.startBeat - SLACK_BEATS + EPS)) fixedMoment({ id: a.id, segment, ...fx }, lines, song.bpm);
    }
    // the line an effect is on: the one its first note starts in (half-open: the next line may start exactly where a
    // re-sung one ends, at a 4-bar block with no rest)
    const startsAt = moment === undefined ? undefined : lineOfMoment(moment).notes[moment.firstNote]!.start;
    const onResung = startsAt === undefined || ranges.some((r) => startsAt >= r.startBeat - EPS && startsAt < r.endBeat - EPS);
    const keep = onResung ? fx.approved === true && moment !== undefined : fx.approved === true || a.muted !== true;
    if (!keep) {
      drop.push(a.id);
      continue;
    }
    place.push(placeOf(moment!, fx.reason, a.id));
  }
  return { place, drop };
}

/** The lead take of each section that plays: a fresh, unmuted soulx-vocal take on Vocal (section → take). A take sung
 *  with a lead-in (a pickup before its section, owner 2026-12-13) is left out: effects are placed in seconds from the
 *  section start, and on such a take they would land a bar off; the engine refuses effects on one. */
export function playingLeadTakes(song: Song): Map<string, AIArtifact> {
  const out = new Map<string, AIArtifact>();
  for (const a of song.aiArtifacts) {
    if (a.kind !== 'soulx-vocal' || a.attachedTo.scope !== 'segment' || a.attachedTo.instrument !== 'Vocal') continue;
    if (a.muted === true || !isTakeFresh(song, a) || a.leadInBeats !== undefined) continue;
    const segment = a.attachedTo.segment;
    if (out.has(segment)) throw new Error(`Add vocal FX: ${segment} has more than one playing lead take (${out.get(segment)!.id}, ${a.id})`);
    out.set(segment, a);
  }
  return out;
}

const DroppedSchema = z.object({ segment: z.string().min(1), words: z.string(), effect: z.enum(VOCAL_FX_EFFECTS), why: z.string().min(1) }).strict();
type Dropped = z.infer<typeof DroppedSchema>;

/** A moment sent to the service, with what the result needs of it. Times in seconds from the section start in the
 *  take (the score time plus the take's delay); a note ends where the voice stops singing it (Line.sungEnds). `rank`
 *  (0 best) and `position` (its line's index among the sung lines) let a ticked moment the service drops be replaced
 *  (tickMoments). */
const PlannedSchema = z
  .object({
    id: z.string().regex(/^m\d+$/u),
    segment: z.string().min(1),
    effect: z.enum(VOCAL_FX_EFFECTS),
    words: z.string(),
    reason: z.string(),
    on: z.boolean(),
    rank: z.number().int().nonnegative(),
    position: z.number().int().nonnegative(),
    takeSha256: Sha256Schema,
    wordStartSec: z.number().finite(),
    /** Where the span ends: the last note's sung end; a hard tune's runs on through the release (moments.ts hardTuneEnd). */
    wordEndSec: z.number().finite(),
    notes: z.array(z.tuple([z.number().finite(), z.number().finite(), z.number().int()])),
    /** The word each note belongs to (one per note), to name a note in the step text. */
    noteWords: z.array(z.string()),
    /** echo: where its copied words start; echo, reverb throw, syllable delay and reverb bloom: the gap after their
     *  last note (moments.ts gapParams). */
    wordsStartSec: z.number().finite().optional(),
    gapStartSec: z.number().finite().optional(),
    gapEndSec: z.number().finite().optional(),
    /** A copy of a chosen moment into another section of its type (copyMoments): the id of the moment it copies. */
    copyOf: z.string().regex(/^m\d+$/u).optional(),
    /** A placed moment that renders an older effect again: that effect's id (the result removes it). */
    replaces: z.string().min(1).optional(),
    /** A placed moment: the pending, unticked effects it displaces (checkPlaced; the result removes them). */
    displaces: z.array(z.string().min(1)).optional(),
    /** A suggestion run's moment: the group id of its position in its section (its alternatives share it), and its
     *  place in the group (0: the top-ranked effect; the first the service renders plays). A moments.json written
     *  before alternatives has neither: each moment a group of its own. */
    group: z.string().min(1).optional(),
    member: z.number().int().nonnegative().optional(),
  })
  .strict()
  .refine((m) => (m.group === undefined) === (m.member === undefined), 'a moment has both a group and its place in it, or neither');
export type Planned = z.infer<typeof PlannedSchema>;

/** A vocal-fx artifact the run keeps whose take plays (keptEffects' fixed): its id, effect and its line's position among the sung lines. */
const KeptSchema = z.object({ id: z.string().min(1), effect: z.enum(VOCAL_FX_EFFECTS), position: z.number().int().nonnegative() }).strict();

/** <files>/moments.json: the chosen moments, the effects kept from before (`kept`: their take plays; `silenced`: the
 *  ids of those whose take is muted, keptEffects), the candidates left out, and the moments step's text. No new moment
 *  only when effects were kept (they fill the song: coordinator's ruling 2026-11-29). A file written before `silenced`
 *  has none: that run kept no effect of a muted take. */
const MomentsFileSchema = z
  .object({
    moments: z.array(PlannedSchema),
    kept: z.array(KeptSchema),
    silenced: z.array(z.string().min(1)).optional(),
    dropped: z.array(DroppedSchema),
    text: z.string().min(1),
    /** A run on placed moments: its patches arrive approved and are added (VocalFxResult.added). */
    place: z.literal(true).optional(),
    /** A run within lines (`within`): the ids of every other effect of the song, kept exactly as they are. */
    untouched: z.array(z.string().min(1)).optional(),
  })
  .strict()
  .refine((f) => f.moments.length > 0 || f.kept.length > 0 || (f.silenced ?? []).length > 0 || (f.untouched ?? []).length > 0, 'a run with no new moment must have kept effects')
  .refine((f) => f.place === undefined || (f.moments.length > 0 && f.kept.length === 0), 'a run on placed moments renders some and keeps none');
type MomentsFile = z.infer<typeof MomentsFileSchema>;

/** fx.json of the service's fx stage (fx.py run). */
const FxJsonSchema = z
  .object({
    patches: z.array(
      z
        .object({
          id: z.string().min(1),
          segment: z.string().min(1),
          file: z.string().min(1),
          preview_file: z.string().min(1).optional(),
          /** An add effect: its preview's span without the effect (the audio the preview mixed it into). */
          without_file: z.string().min(1).optional(),
          start_s: z.number().finite(),
          end_s: z.number().finite(),
          preview_start_s: z.number().finite().optional(),
          preview_end_s: z.number().finite().optional(),
          /** hard_tune only: the notes the singer sang far from their score notes (fx.py hard_tune), locked to the
           *  written note all the same (an audible jump): each its index in the moment's notes and its median sung pitch (MIDI). */
          far_notes: z.array(z.object({ note: z.number().int().nonnegative(), sung: z.number().finite() }).strict()).optional(),
          /** A take sent with its loose version: the patch for that version (fx.py loose_patch) and where it plays there. */
          loose_file: z.string().min(1).optional(),
          loose_start_s: z.number().finite().optional(),
          loose_end_s: z.number().finite().optional(),
        })
        .strict(),
    ),
    dropped: z.array(z.object({ id: z.string().min(1), why: z.string().min(1) }).strict()),
  })
  .strict();

const LABELS = { moments: 'Choosing the moments', store: 'Storing the effects' } as const;
type StepId = keyof typeof LABELS;

/** Score beats from the section start as seconds in the take. */
const takeSec = (beats: number, bpm: number) => (beats * 60) / bpm + TAKE_DELAY_MS / 1000;

/** A check that a moment ends inside its section's lead take (with the service's crossfade handle): null when it does,
 *  else why not. Each take is decoded once to measure it. */
async function takeFit(ctx: VocalFxContext, takes: Map<string, AIArtifact>, lines: readonly Line[], bpm: number): Promise<(c: Candidate) => string | null> {
  const seconds = new Map<string, number>();
  for (const [i, segment] of [...new Set(lines.map((l) => l.segment))].entries()) {
    const sha = takes.get(segment)!.output.sha256;
    const src = join(ctx.takesDir, `${sha}.ogg`);
    if (!existsSync(src)) throw new Error(`the lead take of ${segment} (${sha}.ogg) is missing from the takes`);
    const wav = join(ctx.filesDir, `take-length-${i}.wav`);
    await decodeToWav(ctx.ffmpegBin, src, wav, 1);
    seconds.set(segment, wavSeconds(readFileSync(wav), `the lead take of ${segment}`));
    rmSync(wav);
  }
  return (c) => {
    const line = lines.find((l) => l.segment === c.segment && l.index === c.line);
    if (!line) throw new Error(`Add vocal FX: a moment names ${c.segment} line ${c.line}, which is not a sung line`);
    const length = seconds.get(c.segment);
    if (length === undefined) throw new Error(`Add vocal FX: no measured take for ${c.segment}`);
    const end = takeSec(extent(c, lines, bpm)[1] - line.sectionStart, bpm) + FX_XFADE_SEC;
    return end <= length ? null : `it would run to ${end.toFixed(2)} s, past the end of the section's take (${length.toFixed(2)} s): the singer holds the last note to the take's end`;
  };
}

const droppedText = (d: Dropped) => `${d.effect} on "${d.words}" in ${sectionLabel(d.segment)}: ${d.why}`;

/** A chosen moment as planned for the service (`i`: its index, its id is m<i>; `group`: its position's group id and its
 *  place in the group): times in take time; an echo's copied
 *  words' start and its gap, a reverb throw's, a syllable delay's and a reverb bloom's gap end (moments.ts gapParams). */
export function planMoment(
  c: Candidate & { readonly on: boolean; readonly rank: number; readonly position: number },
  i: number,
  lines: readonly Line[],
  bpm: number,
  takeSha256: string,
  extra: { readonly copyOf?: string; readonly replaces?: string; readonly displaces?: readonly string[]; readonly group?: { readonly id: string; readonly member: number } } = {},
): Planned {
  const line = lines.find((l) => l.segment === c.segment && l.index === c.line);
  if (!line) throw new Error(`Add vocal FX: a chosen moment names ${c.segment} line ${c.line}, which is not a sung line`);
  const notes = line.notes.slice(c.firstNote, c.lastNote + 1);
  const ends = line.sungEnds.slice(c.firstNote, c.lastNote + 1);
  const words = lineWords(line);
  const noteWords = notes.map((_, k) => {
    const w = words.find((x) => x.firstNote <= c.firstNote + k && c.firstNote + k <= x.lastNote);
    if (!w) throw new Error(`Add vocal FX: note ${c.firstNote + k} of ${c.segment} line ${c.line} belongs to no word`);
    return w.text;
  });
  const first = notes[0]!;
  const gap = GAP_EFFECTS.has(c.effect) ? gapParams(c, lines) : undefined;
  return PlannedSchema.parse({
    id: `m${i}`,
    segment: c.segment,
    effect: c.effect,
    words: momentWords(c, lines),
    reason: c.reason,
    on: c.on,
    rank: c.rank,
    position: c.position,
    takeSha256,
    wordStartSec: takeSec(first.start, bpm),
    // a hard tune's span runs on through the sung extension and the release (hardTuneEnd); its notes stay as sung
    wordEndSec: takeSec(c.effect === 'hardTune' ? hardTuneEnd(line, lines, bpm) : ends.at(-1)!, bpm),
    notes: notes.map((n, k) => [takeSec(n.start, bpm), takeSec(ends[k]!, bpm), n.midi]),
    noteWords,
    ...(gap?.wordsStart !== undefined ? { wordsStartSec: takeSec(gap.wordsStart, bpm) } : {}),
    ...(gap?.gapStart !== undefined ? { gapStartSec: takeSec(gap.gapStart, bpm) } : {}),
    ...(gap !== undefined ? { gapEndSec: takeSec(gap.gapEnd, bpm) } : {}),
    ...(extra.copyOf !== undefined ? { copyOf: extra.copyOf } : {}),
    ...(extra.replaces !== undefined ? { replaces: extra.replaces } : {}),
    ...(extra.displaces !== undefined && extra.displaces.length > 0 ? { displaces: [...extra.displaces] } : {}),
    ...(extra.group !== undefined ? { group: extra.group.id, member: extra.group.member } : {}),
  });
}

/** A planned moment as the fx stage takes it (fx.py run). */
export function serviceMoment(m: Planned): Record<string, unknown> {
  return {
    id: m.id,
    effect: serviceEffect(m.effect),
    words: m.words,
    word_start_s: m.wordStartSec,
    word_end_s: m.wordEndSec,
    notes: m.notes,
    ...(m.wordsStartSec !== undefined ? { words_start_s: m.wordsStartSec } : {}),
    ...(m.gapStartSec !== undefined ? { gap_start_s: m.gapStartSec } : {}),
    ...(m.gapEndSec !== undefined ? { gap_end_s: m.gapEndSec } : {}),
  };
}

/** The song's vocal-fx artifacts a new run keeps (owner 2026-11-29): the approved ones whose take is unchanged (the
 *  one they were made from) and fresh, and whose words are still one of its lines (one made on the lines of before
 *  2026-12-12, a run of notes between rests, may span two lines now: out of date, it is chosen again like the rest). `fixed`: those whose take plays, as moments on their lines (fixedMoment), which
 *  new moments make room for. `silenced`: the ids of those whose take is only muted (under a rap, say): kept, silent
 *  while it is muted; no new moment goes in that section (it is not sung). Every other one (a suggestion, ticked or
 *  not, or one whose take was re-sung or went stale) is replaced. */
export function keptEffects(song: Song, lines: readonly Line[]): { fixed: FixedMoment[]; silenced: string[] } {
  const fixed: FixedMoment[] = [];
  const silenced: string[] = [];
  for (const a of vocalFxOf(song)) {
    if (a.vocalFx?.approved !== true || isOldStutter(a.vocalFx)) continue;
    if (a.attachedTo.scope !== 'segment') throw new Error(`Add vocal FX: the vocal-fx artifact "${a.id}" is not attached to a section`);
    const take = vocalFxTakeOf(song, a);
    if (take === undefined || !isTakeFresh(song, take)) continue;
    if (take.muted === true) silenced.push(a.id);
    // `lines` are the playing sections': a muted take's effect is kept silent as it is
    else if (momentsOnWords(a.attachedTo.segment, a.vocalFx.effect, a.vocalFx.words, lines, '').length === 0) continue;
    else fixed.push(fixedMoment({ id: a.id, segment: a.attachedTo.segment, ...a.vocalFx }, lines, song.bpm));
  }
  return { fixed, silenced };
}

/** The moments step's text when the kept effects leave no place for a new one. */
const fillText = (n: number) => `Your ${n} kept effects fill the song; nothing new to add.`;

/** The effects whose patch may start before its section (a reverse swell rising into a word on beat 0, a lead-in
 *  stutter's beat): their previews then play the previous section's take before 0 (fx.py _heard). */
const STARTS_BEFORE_SECTION: ReadonlySet<VocalFxEffect> = new Set<VocalFxEffect>(['reverseSwell', 'stutter']);

/** The section before `segment` in the song's order, or undefined for the first. Errors name a section the song lacks. */
function sectionBefore(song: Song, segment: string): string | undefined {
  const i = song.songStructure.findIndex((s) => s.name === segment);
  if (i < 0) throw new Error(`Add vocal FX: the song has no section "${segment}"`);
  return i === 0 ? undefined : song.songStructure[i - 1]!.name;
}

/** The moments to render: chosen on the sections whose lead take plays, around the effects kept from before
 *  (keptEffects) and never one the person rejected (generator params vocalFxRejected). `within` (after a lines re-sing):
 *  only moments whose first note starts in one of these lines, no copies into other sections, and every other effect of
 *  the song kept exactly as it is (those that play or are approved counting as chosen). */
async function chooseFor(ctx: VocalFxContext, takes: Map<string, AIArtifact>, within?: Resung): Promise<MomentsFile> {
  const song = ctx.input;
  const lines: Line[] = linesOf(song).filter((l) => takes.has(l.segment));
  if (lines.length === 0) throw new Error('Add vocal FX: no section with a playing lead take has sung words');
  const EPS = 1e-6;
  const inside = (c: Candidate) => {
    if (within === undefined) return true;
    const line = lines.find((l) => l.segment === c.segment && l.index === c.line);
    if (line === undefined) throw new Error(`Add vocal FX: a moment names ${c.segment} line ${c.line}, which is not a sung line`);
    const start = line.notes[c.firstNote]!.start;
    return within.some((r) => r.segment === c.segment && start >= r.startBeat - EPS && start < r.endBeat - EPS);
  };
  const existing = within !== undefined ? existingMoments(song, lines, playingIds(takes), new Set(), new Set(within.map((r) => r.segment))) : [];
  const { fixed, silenced } = within !== undefined ? { fixed: existing.filter((e) => !e.displaceable), silenced: [] as string[] } : keptEffects(song, lines);
  const fixedIds = new Set(fixed.map((f) => f.id));
  const untouched = within !== undefined ? vocalFxOf(song).map((a) => a.id).filter((id) => !fixedIds.has(id)) : [];
  const rejected = vocalFxRejectedOf(generatorParams(song).params);
  if (!ctx.model) throw new Error('Add vocal FX needs a language model to read the lyrics with (ASSISTANT_LLM_URL)');
  const cues = await lyricCues(ctx.model, lines, ctx.title, song.bpm);
  // A moment must end inside its take: the singer may hold a section's last note past the take's end (a take's tail
  // varies), and the service refuses a span that runs out of the audio. Measured on the takes themselves.
  const fitsTake = await takeFit(ctx, takes, lines, song.bpm);
  const outOfTake: { c: Candidate; why: string }[] = [];
  const inTake = [...cues, ...melodyCandidates(song, lines, ctx.title)].filter(inside).filter((c) => {
    // only a moment that fits the melody has a span to measure (an echo's copied words as chooseMoments fits them);
    // the others chooseMoments drops with its own reason
    if (fitsMelody(c, lines, song.bpm) !== null) return true;
    const why = fitsTake(c.effect === 'echo' ? { ...c, echoWords: echoWordsThatFit(c, lines, song.bpm) } : c);
    if (why !== null) outOfTake.push({ c, why });
    return why === null;
  });
  const { chosen, dropped, kept } = chooseMoments(inTake, lines, song.bpm, { fixed, rejected, limits: vocalFxLimits(song.genre) });
  // each chosen moment copied into the other sections of its type, for separate approval (owner 2026-11-29)
  const copyRun = within !== undefined ? { copies: [], skipped: [] } : copyMoments(song, lines, song.bpm, chosen, { fixed, rejected });
  const copies = copyRun.copies.filter((c) => fitsTake(c) === null);
  const skipped = [
    ...copyRun.skipped,
    ...copyRun.copies.filter((c) => fitsTake(c) !== null).map((c) => ({ c, segment: c.segment, why: fitsTake(c)! })),
  ];
  const left: Dropped[] = [
    ...[...outOfTake, ...dropped].map(({ c, why }) => ({ segment: c.segment, words: momentWords(c, lines), effect: c.effect, why })),
    ...skipped.map(({ c, segment, why }) => ({ segment, words: momentWords(c, lines), effect: c.effect, why: `a copy of the one in ${sectionLabel(c.segment)}: ${why}` })),
  ];
  // the kept effects take every place left (coordinator's ruling 2026-11-29): the run finishes with nothing new
  const nKept = kept.length + silenced.length + untouched.length;
  const more = untouched.length > 0 ? { untouched } : {};
  if (chosen.length === 0 && nKept > 0) return { moments: [], kept, silenced, ...more, dropped: left, text: fillText(nKept) };
  if (chosen.length === 0) {
    throw new Error(`Add vocal FX found no moment for an effect${left.length ? `: ${left.map(droppedText).join('; ')}` : ' (no candidate at all)'}`);
  }
  // a group id per position, unique to this run (alternatives plan): never one an effect of the song already has
  const run = `g:${randomBytes(6).toString('hex')}`;
  const taken = vocalFxOf(song).find((a) => a.vocalFx?.group !== undefined && a.vocalFx.group.startsWith(`${run}:`));
  if (taken !== undefined) throw new Error(`Add vocal FX: the new group ids ${run}:… are taken already (by "${taken.id}"): run Add vocal FX again`);
  const sha = (c: Candidate) => takes.get(c.segment)!.output.sha256;
  // the positions' top-ranked moments first (m0, m1, …, in chosen order), then their alternatives, then the copies
  const own = chosen.map((c, i) => planMoment(c, i, lines, song.bpm, sha(c), { group: { id: `${run}:${i}`, member: 0 } }));
  let next = chosen.length;
  const alternatives = chosen.flatMap((c: ChosenMoment, i) =>
    c.alternatives.map((a, j) => planMoment({ ...a, on: false, rank: c.rank, position: c.position }, next++, lines, song.bpm, sha(a), { group: { id: own[i]!.group!, member: j + 1 } })),
  );
  const copied = copies.flatMap((c) => {
    const origin = chosen[c.copyOf]!;
    const group = `${run}:${c.copyOf}:${c.segment}`;
    return [c, ...c.alternatives].map((m, j) =>
      planMoment({ ...m, reason: `Like the one in ${sectionLabel(origin.segment)}: ${m.reason}`, on: j === 0 ? c.on : false, rank: c.rank, position: c.position }, next++, lines, song.bpm, sha(m), {
        copyOf: own[c.copyOf]!.id,
        group: { id: group, member: j },
      }),
    );
  });
  const moments = [...own, ...alternatives, ...copied];
  const ticked = own.filter((m) => m.on).length;
  const text = [
    `${own.length} moments, ${ticked} ticked${alternatives.length ? `, with ${alternatives.length} alternative effects` : ''}${copied.length ? `; ${copied.length} copied into other sections of their type (${copied.filter((m) => m.on).length} ticked)` : ''}${kept.length ? `; ${kept.length} kept from before (approved and playing)` : ''}${silenced.length ? `; ${silenced.length} kept from before (approved, their take muted)` : ''}`,
    ...(left.length ? [`left out: ${left.map(droppedText).join('; ')}`] : []),
  ].join('; ');
  return { moments, kept, silenced, ...more, dropped: left, text };
}

/** The sections whose lead take plays (playingLeadTakes), each with its take's id (existingMoments). */
const playingIds = (takes: ReadonlyMap<string, AIArtifact>) => new Map([...takes].map(([segment, a]) => [segment, a.id]));

/** The moments of a run on placed moments (owner 2026-11-29): exactly those placed, each checked (checkPlaced) against
 *  the song's effects (existingMoments: those it overlaps that are pending and off make way) and the placed ones before
 *  it; no language model, no caps, the melody's rules of taste only warning. A refused one is named in the step text
 *  and the result's dropped; the run fails when every one is refused. */
function placeFor(ctx: VocalFxContext, takes: Map<string, AIArtifact>, place: readonly VocalFxPlace[]): MomentsFile {
  const song = ctx.input;
  const lines: Line[] = linesOf(song).filter((l) => takes.has(l.segment));
  const replaced = new Set(place.flatMap((p) => (p.replaces !== undefined ? [p.replaces] : [])));
  // an effect rendered again is not in its own way, nor are its alternatives (a re-render never removes them; the web's
  // rerenderPlan agrees)
  const outOfTheWay = new Set([...replaced].flatMap((id) => vocalFxAlternativesOf(song, id).map((a) => a.id)));
  const existing = existingMoments(song, lines, playingIds(takes), outOfTheWay, new Set(place.map((p) => p.segment)));
  const asked = place.map((p): Candidate & { replaces?: string } => ({
    segment: p.segment,
    line: p.line,
    firstNote: p.firstNote,
    lastNote: p.lastNote,
    effect: p.effect,
    reason: p.reason,
    source: 'lyrics',
    strength: 0,
    ...(p.echoWords !== undefined ? { echoWords: p.echoWords } : {}),
    ...(p.replaces !== undefined ? { replaces: p.replaces } : {}),
  }));
  const allLines = linesOf(song);
  const wordsOf = (c: Candidate) => momentWords(c, allLines);
  const { accepted, refused } = checkPlaced(asked, lines, song.bpm, existing);
  const left: Dropped[] = refused.map(({ c, why }) => ({ segment: c.segment, words: wordsOf(c), effect: c.effect, why }));
  if (accepted.length === 0) throw new Error(`Add vocal FX could not place ${asked.length === 1 ? 'the effect' : 'any of the effects'}: ${left.map(droppedText).join('; ')}`);
  const position = (c: Candidate) => lines.findIndex((l) => l.segment === c.segment && l.index === c.line);
  const moments = accepted.map(({ c, displaces }, i) =>
    planMoment({ ...c, on: true, rank: i, position: position(c) }, i, lines, song.bpm, takes.get(c.segment)!.output.sha256, {
      ...(c.replaces !== undefined ? { replaces: c.replaces } : {}),
      displaces,
    }),
  );
  const named = (id: string) => {
    const e = existing.find((x) => x.id === id)!;
    return `${e.effect} on "${wordsOf(e)}" in ${sectionLabel(e.segment)}`;
  };
  const warnings = accepted.flatMap(({ c, warnings: w }) => w.map((why) => `${c.effect} on "${wordsOf(c)}" in ${sectionLabel(c.segment)}: ${why}`));
  const displaced = [...new Set(accepted.flatMap((a) => a.displaces))];
  const text = [
    `${moments.length} placed ${moments.length === 1 ? 'effect' : 'effects'}, approved`,
    ...(displaced.length ? [`they take the place of the unticked suggestions ${displaced.map(named).join('; ')}`] : []),
    ...(warnings.length ? [`placed anyway: ${warnings.join('; ')}`] : []),
    ...(left.length ? [`refused: ${left.map(droppedText).join('; ')}`] : []),
  ].join('; ');
  return { moments, kept: [], dropped: left, text, place: true };
}

/** The ids of every effect a run keeps: those whose take plays, then those whose take is muted. */
const keptIds = (plan: MomentsFile): string[] => [...plan.kept.map((k) => k.id), ...(plan.silenced ?? []), ...(plan.untouched ?? [])];

/** Encodes a patch WAV and stores it as a take: its sha256. */
async function storePatch(ctx: VocalFxContext, src: string, name: string): Promise<z.infer<typeof Sha256Schema>> {
  mkdirSync(ctx.takesDir, { recursive: true });
  const tmp = join(ctx.takesDir, `.${createHash('sha256').update(ctx.filesDir).digest('hex').slice(0, 12)}-fx-${name}.ogg`);
  await encodePatch(ctx.ffmpegBin, src, tmp);
  const sha256 = createHash('sha256').update(readFileSync(tmp)).digest('hex');
  const dest = join(ctx.takesDir, `${sha256}.ogg`);
  if (existsSync(dest)) unlinkSync(tmp);
  else renameSync(tmp, dest);
  return Sha256Schema.parse(sha256);
}

/** Runs Add vocal FX on the song: the patches, and the moments left out. */
/** Whether this run switches on the bigger chorus reverb (owner 2026-12-05: always, no longer a coin): every run
 *  choosing its own moments on a generated song whose choruses have no lift yet. A run never switches it off: like an
 *  approved effect, it stays. */
export function drawsChorusReverb(song: Song, placed: boolean): boolean {
  return !placed && song.generator !== undefined && !hasChorusLift(song);
}

export async function runVocalFx(ctx: VocalFxContext): Promise<VocalFxResult> {
  // a run on placed moments or within lines changes nothing else of the song: no chorus reverb
  const chorusReverb = drawsChorusReverb(ctx.input, ctx.options !== undefined) ? ({ chorusReverb: true } as const) : {};
  const reverbText = 'chorusReverb' in chorusReverb ? '; the bigger chorus reverb switched on' : '';
  const brain = new Map<StepId, TaskStep>((Object.keys(LABELS) as StepId[]).map((id) => [id, { id, label: LABELS[id], state: 'waiting' }]));
  let service: TaskStep[] = [];
  const publish = () => ctx.setSteps([brain.get('moments')!, ...service, brain.get('store')!]);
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
  const momentsPath = join(ctx.filesDir, 'moments.json');

  let job = ctx.jobs?.fx;
  let plan: MomentsFile;
  if (job === undefined) {
    // A fresh start: no step file of an earlier attempt may be taken for this one's (followJob keeps files it has).
    rmSync(ctx.filesDir, { recursive: true, force: true });
    mkdirSync(ctx.filesDir, { recursive: true });
    const takes = playingLeadTakes(ctx.input);
    if (takes.size === 0) throw new Error(NO_TAKES);
    const place = ctx.options?.place;
    const chosen = await run('moments', async () => {
      const value = place !== undefined ? placeFor(ctx, takes, place) : await chooseFor(ctx, takes, ctx.options?.within);
      writeAtomic(momentsPath, Buffer.from(JSON.stringify(value, null, 2)));
      return { value, text: value.text };
    });
    plan = chosen;
    if (plan.moments.length === 0) {
      // nothing new to render: the result only keeps the kept effects
      const kept = keptIds(plan);
      return run('store', async () => ({ value: VocalFxResultSchema.parse({ patches: [], dropped: plan.dropped, kept, ...chorusReverb }), text: `nothing new to store${reverbText}` }));
    }
    const segments = [...new Set(plan.moments.map((m) => m.segment))];
    /** A section's lead take decoded for the service (stereo 44.1 kHz WAV, base64). */
    const decoded = async (segment: string, name: string, version: 'heard' | 'loose' = 'heard'): Promise<string> => {
      const take = takes.get(segment)!;
      const sha = version === 'loose' ? take.variants!.loose!.sha256 : take.output.sha256;
      const src = join(ctx.takesDir, `${sha}.ogg`);
      if (!existsSync(src)) throw new Error(`the lead take of ${segment}${version === 'loose' ? ' as sung (loose)' : ''} (${sha}.ogg) is missing from the takes`);
      const wav = join(ctx.filesDir, `${name}.wav`);
      await decodeToWav(ctx.ffmpegBin, src, wav, 2);
      return readFileSync(wav).toString('base64');
    };
    const sections = [];
    for (const [i, segment] of segments.entries()) {
      if (ctx.signal.aborted) throw new CancelledError();
      const moments = plan.moments.filter((m) => m.segment === segment);
      // A preview starting before the section plays the previous section's lead take there (owner 2026-11-29: the
      // swell's preview started too late), or silence where none plays (null).
      let previous: { audio: string; start_s: number } | null | undefined;
      if (moments.some((m) => STARTS_BEFORE_SECTION.has(m.effect))) {
        const before = sectionBefore(ctx.input, segment);
        if (before === undefined || !takes.has(before)) previous = null;
        else {
          const start_s = sectionStartSec(ctx.input, before) - sectionStartSec(ctx.input, segment);
          if (!(start_s < 0)) throw new Error(`Add vocal FX: the section before ${segment}, ${before}, has no bars, but a lead take is sung on it`);
          previous = { audio: await decoded(before, `previous-${i}`), start_s };
        }
      }
      sections.push({
        segment,
        audio: await decoded(segment, `take-${i}`),
        // the take as sung (played with Tightening off), for each patch's loose version (owner 2026-12-05)
        ...(takes.get(segment)!.variants?.loose !== undefined ? { loose: await decoded(segment, `loose-${i}`, 'loose') } : {}),
        moments: moments.map(serviceMoment),
        ...(previous !== undefined ? { previous } : {}),
      });
    }
    if (ctx.signal.aborted) throw new CancelledError();
    // the song's metre, explicitly, as with every request to the vocals service
    const ts = timeSignatureOf(ctx.input);
    job = await ctx.client.submit({ stage: 'fx', bpm: ctx.input.bpm, beats_per_bar: beatsPerBar(ts), time_signature: ts, sections });
    ctx.setJobs({ fx: job });
  } else {
    if (!existsSync(momentsPath)) throw new Error(`the task's chosen moments (${momentsPath}) are missing, so the running effects cannot be stored: run Add vocal FX again`);
    plan = MomentsFileSchema.parse(JSON.parse(readFileSync(momentsPath, 'utf8')));
    brain.set('moments', { id: 'moments', label: LABELS.moments, state: 'done', text: plan.text });
    publish();
  }

  let fxJson: Buffer;
  try {
    fxJson = await followJob({ client: ctx.client, filesDir: ctx.filesDir, pollMs: ctx.pollMs, signal: ctx.signal }, 'fx', job, (steps) => {
      service = steps;
      publish();
    });
  } catch (err) {
    if (err instanceof JobLostError) throw new Error('the vocal service lost the job: run Add vocal FX again');
    if (err instanceof ServiceJobError && AUDIO_FAILURE.test(err.message)) throw new Error(freshChoice(err.message));
    throw err;
  }

  return run('store', async () => {
    const fx = FxJsonSchema.parse(JSON.parse(fxJson.toString('utf8')));
    const byId = new Map(plan.moments.map((m) => [m.id, m]));
    const seen = new Set<string>();
    const momentOf = (id: string) => {
      const m = byId.get(id);
      if (!m) throw new Error(`the vocal service's fx.json names a moment "${id}" that was not asked for`);
      if (seen.has(id)) throw new Error(`the vocal service's fx.json names the moment "${id}" more than once`);
      seen.add(id);
      return m;
    };
    const fileOf = (name: string) => {
      if (!isPlainFileName(name)) throw new Error(`the vocal service's fx.json names a file "${name}" that is not a plain file name`);
      const path = join(ctx.filesDir, 'fx', name);
      if (!existsSync(path)) throw new Error(`the patch ${name} was not among the files the vocal service's steps made`);
      return path;
    };
    const lost: Dropped[] = fx.dropped.map((d) => {
      const m = momentOf(d.id);
      return { segment: m.segment, words: m.words, effect: m.effect, why: d.why };
    });
    const patches: VocalFxPatch[] = [];
    const placed: Planned[] = [];
    /** The step text's notes on the hard-tuned notes the singer sang far from the melody (locked to the melody's note all
     *  the same: an audible jump). */
    const farTexts: string[] = [];
    for (const p of fx.patches) {
      if (ctx.signal.aborted) throw new CancelledError();
      const m = momentOf(p.id);
      if (p.segment !== m.segment) throw new Error(`the vocal service placed the moment ${p.id} in ${p.segment}, but it was asked for in ${m.segment}`);
      const mode = VOCAL_FX_MODE[m.effect];
      const add = mode === 'add';
      if (add !== (p.preview_file !== undefined) || add !== (p.without_file !== undefined) || add !== (p.preview_end_s !== undefined) || add !== (p.preview_start_s !== undefined)) {
        throw new Error(
          `the vocal service's patch ${p.id} (${m.effect}) ${add ? 'lacks a preview, its audio without the effect or its start or end (preview_file, without_file, preview_start_s, preview_end_s), which an add effect needs' : 'has a preview, which only an add effect has'}`,
        );
      }
      if (p.far_notes !== undefined) {
        if (m.effect !== 'hardTune') throw new Error(`the vocal service's patch ${p.id} (${m.effect}) has far notes, which only a hard tune has`);
        for (const f of p.far_notes) {
          const note = m.notes[f.note];
          if (note === undefined) throw new Error(`the vocal service's patch ${p.id} names a far note ${f.note}, but the moment has notes 0-${m.notes.length - 1}`);
          farTexts.push(`hard tune on "${m.words}" in ${sectionLabel(m.segment)}: the singer sang "${m.noteWords[f.note]!}" at ${f.sung} where the melody has ${note[2]}; it was locked to the melody's note`);
        }
      }
      const src = fileOf(p.file);
      const durationSeconds = wavSeconds(readFileSync(src), p.file);
      const sha256 = await storePatch(ctx, src, p.id);
      const previewSha256 = p.preview_file === undefined ? undefined : await storePatch(ctx, fileOf(p.preview_file), `${p.id}-preview`);
      const previewWithoutSha256 = p.without_file === undefined ? undefined : await storePatch(ctx, fileOf(p.without_file), `${p.id}-without`);
      // A take sent with its loose version gets each patch's loose version back (Tightening off plays it).
      const sentLoose = ctx.input.aiArtifacts.some((a) => a.kind === 'soulx-vocal' && a.output.sha256 === m.takeSha256 && a.variants?.loose !== undefined);
      const hasLoose = p.loose_file !== undefined && p.loose_start_s !== undefined && p.loose_end_s !== undefined;
      if (sentLoose !== hasLoose || (!hasLoose && (p.loose_file ?? p.loose_start_s ?? p.loose_end_s) !== undefined)) {
        throw new Error(`the vocal service's patch ${p.id} ${sentLoose ? 'lacks its loose version (loose_file, loose_start_s, loose_end_s), though its take was sent with one' : 'has a loose version, though its take was sent without one'}`);
      }
      const loose = hasLoose
        ? { sha256: await storePatch(ctx, fileOf(p.loose_file!), `${p.id}-loose`), durationSeconds: wavSeconds(readFileSync(fileOf(p.loose_file!)), p.loose_file!), startSec: p.loose_start_s!, endSec: p.loose_end_s! }
        : undefined;
      placed.push(m);
      patches.push({
        segment: m.segment,
        sha256,
        durationSeconds,
        takeSha256: m.takeSha256,
        on: m.on,
        fx: {
          effect: m.effect,
          mode,
          startSec: p.start_s,
          endSec: p.end_s,
          words: m.words,
          reason: m.reason,
          ...(m.group !== undefined ? { group: m.group } : {}),
          ...(previewSha256 !== undefined ? { previewSha256 } : {}),
          ...(previewWithoutSha256 !== undefined ? { previewWithoutSha256 } : {}),
          ...(p.preview_start_s !== undefined ? { previewStartSec: p.preview_start_s } : {}),
          ...(p.preview_end_s !== undefined ? { previewEndSec: p.preview_end_s } : {}),
          ...(loose !== undefined ? { loose } : {}),
        },
      });
    }
    const missing = plan.moments.filter((m) => !seen.has(m.id)).map((m) => m.id);
    if (missing.length) throw new Error(`the vocal service's fx.json neither placed nor dropped the moments ${missing.join(', ')}`);
    if (patches.length === 0) throw new Error(`the vocal service placed no effect: ${lost.map(droppedText).join('; ')}`);
    // A group's first placed member plays in its place (the top-ranked one, or the next when the service left it out:
    // alternatives plan); the others of the group are off. A ticked position the service left out entirely makes
    // room: the next placed ones that the tick rules allow are ticked (the kept effects counting as ticked). Copies
    // count in no cap: each is ticked when its original is (as planned when the service left the original out).
    // Placed moments all play (approved).
    const groupOf = (m: Planned) => (m.group === undefined ? JSON.stringify(['', m.id]) : JSON.stringify([m.segment, m.group]));
    const lead = new Map<string, Planned>();
    for (const m of [...placed].sort((a, b) => (a.member ?? 0) - (b.member ?? 0))) if (!lead.has(groupOf(m))) lead.set(groupOf(m), m);
    /** The groups planned ticked: their top-ranked moment was. */
    const plannedOn = new Set(plan.moments.filter((m) => m.on).map(groupOf));
    const ownLeads = [...lead.values()].filter((m) => m.copyOf === undefined);
    const ranked = [...ownLeads].sort((a, b) => a.rank - b.rank);
    // A ticked group's lead stays ticked; one playing in place of a top-ranked effect the service left out (member > 0)
    // is not ticked when its effect has MAX_ON_PER_EFFECT ticked already (owner's variety rule; coordinator's ruling,
    // fix round 1): it is stored, muted, and named.
    const stillOn: Planned[] = [];
    const notTicked: string[] = [];
    const tickedOf = (e: VocalFxEffect) => plan.kept.filter((k) => k.effect === e).length + stillOn.filter((m) => m.effect === e).length;
    const plannedLeads = ranked.filter((m) => plannedOn.has(groupOf(m)));
    for (const m of plannedLeads.filter((x) => (x.member ?? 0) === 0)) stillOn.push(m);
    for (const m of plannedLeads.filter((x) => (x.member ?? 0) > 0)) {
      if (tickedOf(m.effect) < vocalFxLimits(ctx.input.genre).maxOnPerEffect) {
        stillOn.push(m);
        continue;
      }
      const top = plan.moments.find((x) => groupOf(x) === groupOf(m) && x.member === 0);
      if (top === undefined) throw new Error(`the moment ${m.id} is in a group (${m.group}) with no top-ranked moment`);
      notTicked.push(`the ${m.effect} on "${m.words}" in ${sectionLabel(m.segment)} plays in place of the ${top.effect} the vocal service left out, but is not ticked: ${vocalFxLimits(ctx.input.genre).maxOnPerEffect} ${m.effect} effects are ticked already`);
    }
    const ticked = plan.place
      ? new Set<{ readonly effect: VocalFxEffect; readonly position: number }>(placed)
      : tickMoments<{ readonly effect: VocalFxEffect; readonly position: number }>([...plan.kept, ...ranked], (m) => m.position, new Set([...plan.kept, ...stillOn]), vocalFxLimits(ctx.input.genre));
    const promoted = ownLeads.filter((m) => ticked.has(m) && !plannedOn.has(groupOf(m)));
    const onOf = (m: Planned): boolean => {
      if (lead.get(groupOf(m)) !== m) return false;
      if (m.copyOf === undefined) return ticked.has(m);
      const origin = byId.get(m.copyOf);
      if (origin === undefined) throw new Error(`the moment ${m.id} copies "${m.copyOf}", which is not one of the task's moments`);
      const originLead = lead.get(groupOf(origin));
      return originLead !== undefined ? ticked.has(originLead) : plannedOn.has(groupOf(m));
    };
    patches.forEach((p, i) => {
      p.on = onOf(placed[i]!);
      if (plan.place) p.fx = { ...p.fx, approved: true };
    });
    if (lost.length) {
      // The moments step names every moment left out, the service's too, and what was ticked in their place.
      const step = brain.get('moments')!;
      const instead = promoted.length ? `; ticked instead: ${promoted.map((m) => `${m.effect} on "${m.words}" in ${sectionLabel(m.segment)}`).join('; ')}` : '';
      const unticked = notTicked.length ? `; ${notTicked.join('; ')}` : '';
      brain.set('moments', { ...step, text: `${plan.text}; the vocal service left out: ${lost.map(droppedText).join('; ')}${instead}${unticked}` });
    }
    const dropped = [...plan.dropped, ...lost];
    // only the placed moments the service rendered replace or displace anything
    if (plan.place) {
      patches.forEach((p, i) => {
        const m = placed[i]!;
        if (m.replaces !== undefined) p.replaces = m.replaces;
        if (m.displaces !== undefined) p.displaces = [...m.displaces];
      });
    }
    const value = VocalFxResultSchema.parse(plan.place ? { patches, dropped, added: true } : { patches, dropped, kept: keptIds(plan), ...chorusReverb });
    return { value, text: [`${patches.length} effects stored`, ...farTexts].join('; ') + reverbText };
  });
}

/** The song with an Add vocal FX result's patches as its vocal-fx artifacts. A changed song (SongChangedError) when a
 *  take a patch was made from is no longer one of the song's. */
export function vocalFxInto(song: Song, result: VocalFxResult): Song {
  const r = VocalFxResultSchema.parse(result);
  for (const p of r.patches) {
    const take = song.aiArtifacts.some(
      (a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === p.segment && a.attachedTo.instrument === 'Vocal' && a.output.sha256 === p.takeSha256,
    );
    if (!take) throw new SongChangedError(`the lead take of ${p.segment} was re-sung (no take ${p.takeSha256} any more)`, VOCAL_FX_CHANGED);
  }
  return applyVocalFx(song, r);
}
