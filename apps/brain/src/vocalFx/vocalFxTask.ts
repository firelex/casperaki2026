// Add vocal FX (docs/superpowers/specs/2026-11-29-vocal-fx-design.md §5): word-painting effects on the sung lead.
// The moments are chosen on the sections whose lead take plays (the melody's rules and a language model reading the
// lyrics: moments.ts, cues.ts), sent with the takes to the vocals service's fx stage
// (apps/models/services/vocals/pipeline/fx.py), and the patches it renders are stored as takes
// (<takes dir>/<sha256>.ogg). The result becomes the song's vocal-fx artifacts (applyVocalFx) while the takes the
// patches were made from are still the song's.
//
// Steps: align (a song with a playing rap take: the rap's words lined up with its audio, rapAlign.ts), moments (chosen,
// and what was left out and why), the service's own steps, store (the patches stored).
// The language model's answer cannot be repeated, so the chosen moments are written to <files>/moments.json before the
// service job is submitted; a task resumed after a restart reads them back instead of choosing again.

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { applyVocalFx, generatorParams, isRapClip, vocalFxRejectedOf, VocalFxResultSchema, withRapWords, type VocalFxPatch, type VocalFxResult } from '@casperaki/arrangement';
import { artifactOutput, isOldStutter, isRapFx, isTakeFresh, sectionStartSec, vocalFxTakeOf, Sha256Schema, VOCAL_FX_EFFECTS, VOCAL_FX_MODE, vocalFxAlternativesOf, vocalFxOf, type AIArtifact, type Song, type VocalFxEffect } from '@casperaki/song-schema';

import { sectionLabel } from '../ace/aceLayerTask.js';
import type { ChatModel } from '../llm/chatModel.js';
import { CancelledError, encodePatch, ServiceJobError, followJob, isPlainFileName, SongChangedError, wavSeconds, writeAtomic } from '../sing/singTask.js';
import { decodeToWav } from '../sing/transcribeTask.js';
import { JobLostError, type VocalsClient } from '../sing/vocalsClient.js';
import type { TaskJobs, TaskStep } from '../store.js';
import { alignRapTakes, isRapTakePlaying, playingRapTakes, RapStepSchema, type RapStep } from './rapAlign.js';
import { lyricCues } from './cues.js';
import {
  beatRepeatSpan,
  dropoutSpanSec,
  checkPlaced,
  chooseMoments,
  copyMoments,
  existingMoments,
  fixedMoment,
  GAP_EFFECTS,
  gapParams,
  hardTuneEnd,
  isOlderVersionFx,
  leadAndRapLinesOf,
  lineTakeDelaySec,
  lineWords,
  MAX_ON_PER_EFFECT,
  melodyCandidates,
  momentWords,
  playingKey,
  sameLine,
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
/** The message an Add vocal FX result fails with when a rap take whose words it lined up was made again. */
export const RAP_CHANGED = 'The rap was made again while effects were added: run Add vocal FX again';
/** Why a song has no take to add effects to: no lead take plays, and no rap take (rap FX plan, Task R2). */
export const NO_TAKES = 'Sing the lead vocal or make the rap first: Add vocal FX needs a sung or rapped take';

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

/** The effects the fx stage renders: all but the band effects (a dropout has no audio: it is never sent). */
type ServiceEffect = Exclude<VocalFxEffect, 'dropout'>;

/** Whether a moment's effect is rendered by the vocals service: a band effect (a dropout) is not (it has no audio; the
 *  engine adapter lowers the band). */
const rendered = (effect: VocalFxEffect): effect is ServiceEffect => VOCAL_FX_MODE[effect] !== 'band';

/** The fx stage's names of the effects (fx.py EFFECTS). */
const SERVICE_EFFECT: Record<ServiceEffect, string> = {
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
  pingPongStutter: 'ping_pong_stutter',
  rhymeStack: 'rhyme_stack',
  lowDouble: 'low_double',
  beatRepeat: 'beat_repeat',
};

function serviceEffect(effect: VocalFxEffect): string {
  if (!rendered(effect)) throw new Error(`Add vocal FX: a ${effect} has no audio and is never sent to the vocals service`);
  return SERVICE_EFFECT[effect];
}

/** A placed moment (owner 2026-11-29): the shared schema (@casperaki/song-schema/vocal-fx-moments). */
export { VocalFxPlaceSchema };
export type VocalFxPlace = PlaceMoment;

/** The task's options: none for a run that suggests, `place` for one that renders exactly the moments placed. */
export const VocalFxOptionsSchema = z
  .object({ place: z.array(VocalFxPlaceSchema).min(1, 'place at least one moment') })
  .strict()
  .refine((o) => new Set(o.place.flatMap((p) => (p.replaces ? [p.replaces] : []))).size === o.place.filter((p) => p.replaces).length, 'an effect may be rendered again only once per run');
export type VocalFxOptions = z.infer<typeof VocalFxOptionsSchema>;

/** Errors (for a 400) naming a placed moment the song cannot have: a section with no sung line of that index (a rap
 *  moment whose rap take is muted or out of date says so), notes past the line's, or a `replaces` id that is not a
 *  vocal-fx artifact of the song. Whether it fits is the task's
 *  check (checkPlaced). */
export function placeInputProblem(song: Song, place: readonly VocalFxPlace[]): string | null {
  const lines = leadAndRapLinesOf(song, (a) => isRapTakePlaying(song, a));
  for (const p of place) {
    const line = lines.find((l) => sameLine(l, p));
    if (!line && p.rap === true) {
      // a rap take there that does not play: say why, not that the section has no rap line (R2 review)
      const here = song.aiArtifacts.filter((a) => isRapClip(a) && a.attachedTo.scope === 'segment' && a.attachedTo.segment === p.segment);
      if (here.length > 0 && !here.some((a) => isRapTakePlaying(song, a))) {
        if (here.every((a) => a.muted === true)) return `The rap take of ${sectionLabel(p.segment)} is muted: unmute it to add the effect.`;
        return `The rap take of ${sectionLabel(p.segment)} no longer plays: the section changed after it was rapped. Make the rap again (Rap), then add the effect.`;
      }
    }
    if (!line) return `${sectionLabel(p.segment)} has no ${p.rap ? 'rap line (with its words lined up)' : 'sung line'} ${p.line + 1}`;
    if (p.firstNote > p.lastNote || p.lastNote >= line.notes.length) return `${sectionLabel(p.segment)} line ${p.line + 1} has notes 0-${line.notes.length - 1}, not ${p.firstNote}-${p.lastNote}`;
    if (p.replaces !== undefined) {
      const old = vocalFxOf(song).find((a) => a.id === p.replaces);
      if (!old?.vocalFx) return `"${p.replaces}" is not a vocal effect of the song`;
      if (old.attachedTo.scope !== 'segment' || old.attachedTo.segment !== p.segment || old.vocalFx.effect !== p.effect || isRapFx(old) !== (p.rap === true)) return `"${p.replaces}" is not a ${p.effect} in ${sectionLabel(p.segment)}, so this cannot render it again`;
      if (!isOlderVersionFx(old.vocalFx)) return `"${p.replaces}" was made by the current version: only an older one is rendered again`;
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

/** The lead take of each section that plays: a fresh, unmuted soulx-vocal take on Vocal (section → take). */
export function playingLeadTakes(song: Song): Map<string, AIArtifact> {
  const out = new Map<string, AIArtifact>();
  for (const a of song.aiArtifacts) {
    if (a.kind !== 'soulx-vocal' || a.attachedTo.scope !== 'segment' || a.attachedTo.instrument !== 'Vocal') continue;
    if (a.muted === true || !isTakeFresh(song, a)) continue;
    const segment = a.attachedTo.segment;
    if (out.has(segment)) throw new Error(`Add vocal FX: ${segment} has more than one playing lead take (${out.get(segment)!.id}, ${a.id})`);
    out.set(segment, a);
  }
  return out;
}

/** The rap take of each section that plays (rapAlign.ts playingRapTakes: on a rap track, not muted), section → take.
 *  Errors name a section with two. */
export function playingRapTakesBySection(song: Song): Map<string, AIArtifact> {
  const out = new Map<string, AIArtifact>();
  for (const a of playingRapTakes(song)) {
    if (a.attachedTo.scope !== 'segment') throw new Error(`Add vocal FX: the rap take "${a.id}" is not attached to a section`);
    const segment = a.attachedTo.segment;
    if (out.has(segment)) throw new Error(`Add vocal FX: ${segment} has more than one playing rap take`);
    out.set(segment, a);
  }
  return out;
}

/** Whether the song has a take Add vocal FX can work on: a playing lead take, or a playing rap take. */
export function hasFxTakes(song: Song): boolean {
  return playingLeadTakes(song).size > 0 || playingRapTakes(song).length > 0;
}

/** The takes a run works on: the lead's and the rap's that play, by section. */
type Takes = { readonly lead: ReadonlyMap<string, AIArtifact>; readonly rap: ReadonlyMap<string, AIArtifact> };

/** The take a moment or line is on: its section's playing lead take, or its rap take. Errors name one with none. */
function takeOf(takes: Takes, segment: string, rap: boolean): AIArtifact {
  const t = (rap ? takes.rap : takes.lead).get(segment);
  if (t === undefined) throw new Error(`Add vocal FX: ${segment} has no playing ${rap ? 'rap' : 'lead'} take`);
  return t;
}

/** The lines a run may use: the sung lines of the sections whose lead take plays, and the rap lines of the playing rap
 *  takes (lined up: their words on the take). */
function playingLines(song: Song, takes: Takes): Line[] {
  return leadAndRapLinesOf(song, (a) => isRapTakePlaying(song, a)).filter((l) => (l.rap !== undefined ? takes.rap.get(l.segment)?.id === l.rap.takeId : takes.lead.has(l.segment)));
}

/** The section of the fx stage a moment goes in: its section for a sung take, "<section> (rap)" for the rap's take (a
 *  section may send both). */
const serviceSection = (m: { readonly segment: string; readonly rapTrack?: string | undefined }) => (m.rapTrack !== undefined ? `${m.segment} (rap)` : m.segment);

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
    /** A moment on the rap (rap FX plan, Task R2): the rap take's track ("Rap"); it has no notes (no pitch). Absent: on
     *  the lead's sung take. */
    rapTrack: z.string().min(1).optional(),
  })
  .strict()
  .refine((m) => (m.group === undefined) === (m.member === undefined), 'a moment has both a group and its place in it, or neither')
  .refine((m) => m.rapTrack === undefined || m.notes.length === 0, 'a rap moment has no notes');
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
    /** The rap takes lined up before the moments (rapAlign.ts), when the song had a playing rap take. A file written
     *  before rap alignment has none. */
    rap: RapStepSchema.optional(),
  })
  .strict()
  .refine((f) => f.moments.length > 0 || f.kept.length > 0 || (f.silenced ?? []).length > 0, 'a run with no new moment must have kept effects')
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
        })
        .strict(),
    ),
    dropped: z.array(z.object({ id: z.string().min(1), why: z.string().min(1) }).strict()),
  })
  .strict();

const LABELS = { align: "Lining up the rap's words", moments: 'Choosing the moments', store: 'Storing the effects' } as const;
type StepId = keyof typeof LABELS;

/** Score beats from the section start as seconds in a line's take (a sung take starts TAKE_DELAY_MS late, a rap take
 *  on time: lineTakeDelaySec). */
const takeSecOf = (line: Line) => (beats: number, bpm: number) => (beats * 60) / bpm + lineTakeDelaySec(line);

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
  extra: { readonly copyOf?: string; readonly replaces?: string; readonly displaces?: readonly string[]; readonly group?: { readonly id: string; readonly member: number }; readonly rapTrack?: string } = {},
): Planned {
  const line = lines.find((l) => sameLine(l, c));
  if (!line) throw new Error(`Add vocal FX: a chosen moment names ${c.segment} ${c.rap ? 'rap ' : ''}line ${c.line}, which is not a line of the song`);
  if ((line.rap !== undefined) !== (extra.rapTrack !== undefined)) throw new Error(`Add vocal FX: the moment on ${c.segment} line ${c.line} is ${line.rap !== undefined ? 'on the rap but names no rap track' : 'sung but names a rap track'}`);
  const takeSec = takeSecOf(line);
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
    // a beat repeat (Task R3) is on the grid: from the section's last half bar to the later of the section's end and
    // its last word's end (beatRepeatSpan; fx.py beat_repeat)
    // a dropout (Task R4, never sent) is its span: its word's sung onset to the next section's start (dropoutSpanSec)
    wordStartSec: c.effect === 'dropout' ? dropoutSpanSec(c, lines, bpm)[0] : takeSec(c.effect === 'beatRepeat' ? beatRepeatSpan(c, lines, bpm)[0] : first.start, bpm),
    // a hard tune's span runs on through the sung extension and the release (hardTuneEnd); its notes stay as sung
    wordEndSec: c.effect === 'dropout' ? dropoutSpanSec(c, lines, bpm)[1] : takeSec(c.effect === 'hardTune' ? hardTuneEnd(line, lines, bpm) : c.effect === 'beatRepeat' ? beatRepeatSpan(c, lines, bpm)[1] : ends.at(-1)!, bpm),
    // a rapped word has no pitch: a rap moment sends no notes (only a hard tune and the in-word stutter read them, and
    // neither goes on rap: RAP_EFFECTS)
    notes:
      line.rap !== undefined
        ? []
        : notes.map((n, k) => {
            if (n.midi === undefined) throw new Error(`Add vocal FX: the sung note at beat ${n.start} of ${c.segment} has no pitch`);
            return [takeSec(n.start, bpm), takeSec(ends[k]!, bpm), n.midi];
          }),
    noteWords,
    ...(gap?.wordsStart !== undefined ? { wordsStartSec: takeSec(gap.wordsStart, bpm) } : {}),
    ...(gap?.gapStart !== undefined ? { gapStartSec: takeSec(gap.gapStart, bpm) } : {}),
    ...(gap !== undefined ? { gapEndSec: takeSec(gap.gapEnd, bpm) } : {}),
    ...(extra.copyOf !== undefined ? { copyOf: extra.copyOf } : {}),
    ...(extra.replaces !== undefined ? { replaces: extra.replaces } : {}),
    ...(extra.displaces !== undefined && extra.displaces.length > 0 ? { displaces: [...extra.displaces] } : {}),
    ...(extra.group !== undefined ? { group: extra.group.id, member: extra.group.member } : {}),
    ...(extra.rapTrack !== undefined ? { rapTrack: extra.rapTrack } : {}),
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
 *  one they were made from) and fresh. `fixed`: those whose take plays, as moments on their lines (fixedMoment), which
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
    else fixed.push(fixedMoment({ id: a.id, segment: a.attachedTo.segment, rap: isRapFx(a), ...a.vocalFx }, lines, song.bpm));
  }
  return { fixed, silenced };
}

/** The moments step's text when the kept effects leave no place for a new one. */
const fillText = (n: number) => `Your ${n} kept effects fill the song; nothing new to add.`;

/** The effects whose patch may start before its section (a reverse swell rising into a word on beat 0, a lead-in or
 *  ping-pong stutter's beat): their previews then play the previous section's take before 0 (fx.py _heard). */
const STARTS_BEFORE_SECTION: ReadonlySet<VocalFxEffect> = new Set<VocalFxEffect>(['reverseSwell', 'stutter', 'pingPongStutter']);

/** The section before `segment` in the song's order, or undefined for the first. Errors name a section the song lacks. */
function sectionBefore(song: Song, segment: string): string | undefined {
  const i = song.songStructure.findIndex((s) => s.name === segment);
  if (i < 0) throw new Error(`Add vocal FX: the song has no section "${segment}"`);
  return i === 0 ? undefined : song.songStructure[i - 1]!.name;
}

/** The rap track of a moment's take, for planMoment (undefined on a sung take). */
const rapTrackOf = (takes: Takes, c: Pick<Candidate, 'segment' | 'rap'>): { rapTrack?: string } => {
  if (c.rap !== true) return {};
  const at = takeOf(takes, c.segment, true).attachedTo;
  if (at.scope !== 'segment' || at.instrument === undefined) throw new Error(`Add vocal FX: the rap take of ${c.segment} is not on a track`);
  return { rapTrack: at.instrument };
};

/** Why a run has no line to work on. */
const NO_LINES = 'Add vocal FX: no section with a playing lead take has sung words, and no playing rap take has its words lined up';

/** The moments to render: chosen on the sections whose lead take plays and on the playing rap takes' lines (`song`:
 *  the run's input with the rap words this run lined up), around the effects kept from before (keptEffects) and never
 *  one the person rejected (generator params vocalFxRejected). */
async function chooseFor(ctx: VocalFxContext, song: Song, takes: Takes): Promise<MomentsFile> {
  const lines: Line[] = playingLines(song, takes);
  if (lines.length === 0) throw new Error(NO_LINES);
  const { fixed, silenced } = keptEffects(song, lines);
  const rejected = vocalFxRejectedOf(generatorParams(song).params);
  if (!ctx.model) throw new Error('Add vocal FX needs a language model to read the lyrics with (ASSISTANT_LLM_URL)');
  const cues = await lyricCues(ctx.model, lines, ctx.title, song.bpm);
  const { chosen, dropped, kept } = chooseMoments([...cues, ...melodyCandidates(song, lines, ctx.title)], lines, song.bpm, { fixed, rejected });
  // each chosen moment copied into the other sections of its type, for separate approval (owner 2026-11-29)
  const { copies, skipped } = copyMoments(song, lines, song.bpm, chosen, { fixed, rejected });
  const left: Dropped[] = [
    ...dropped.map(({ c, why }) => ({ segment: c.segment, words: momentWords(c, lines), effect: c.effect, why })),
    ...skipped.map(({ c, segment, why }) => ({ segment, words: momentWords(c, lines), effect: c.effect, why: `a copy of the one in ${sectionLabel(c.segment)}: ${why}` })),
  ];
  // the kept effects take every place left (coordinator's ruling 2026-11-29): the run finishes with nothing new
  const nKept = kept.length + silenced.length;
  if (chosen.length === 0 && nKept > 0) return { moments: [], kept, silenced, dropped: left, text: fillText(nKept) };
  if (chosen.length === 0) {
    throw new Error(`Add vocal FX found no moment for an effect${left.length ? `: ${left.map(droppedText).join('; ')}` : ' (no candidate at all)'}`);
  }
  // a group id per position, unique to this run (alternatives plan): never one an effect of the song already has
  const run = `g:${randomBytes(6).toString('hex')}`;
  const taken = vocalFxOf(song).find((a) => a.vocalFx?.group !== undefined && a.vocalFx.group.startsWith(`${run}:`));
  if (taken !== undefined) throw new Error(`Add vocal FX: the new group ids ${run}:… are taken already (by "${taken.id}"): run Add vocal FX again`);
  const sha = (c: Candidate) => artifactOutput(takeOf(takes, c.segment, c.rap === true)).sha256;
  // the positions' top-ranked moments first (m0, m1, …, in chosen order), then their alternatives, then the copies
  const own = chosen.map((c, i) => planMoment(c, i, lines, song.bpm, sha(c), { group: { id: `${run}:${i}`, member: 0 }, ...rapTrackOf(takes, c) }));
  let next = chosen.length;
  const alternatives = chosen.flatMap((c: ChosenMoment, i) =>
    c.alternatives.map((a, j) => planMoment({ ...a, on: false, rank: c.rank, position: c.position }, next++, lines, song.bpm, sha(a), { group: { id: own[i]!.group!, member: j + 1 }, ...rapTrackOf(takes, a) })),
  );
  const copied = copies.flatMap((c) => {
    const origin = chosen[c.copyOf]!;
    const group = `${run}:${c.copyOf}:${c.segment}`;
    return [c, ...c.alternatives].map((m, j) =>
      planMoment({ ...m, reason: `Like the one in ${sectionLabel(origin.segment)}: ${m.reason}`, on: j === 0 ? c.on : false, rank: c.rank, position: c.position }, next++, lines, song.bpm, sha(m), {
        copyOf: own[c.copyOf]!.id,
        group: { id: group, member: j },
        ...rapTrackOf(takes, m),
      }),
    );
  });
  const moments = [...own, ...alternatives, ...copied];
  const ticked = own.filter((m) => m.on).length;
  const text = [
    `${own.length} moments, ${ticked} ticked${alternatives.length ? `, with ${alternatives.length} alternative effects` : ''}${copied.length ? `; ${copied.length} copied into other sections of their type (${copied.filter((m) => m.on).length} ticked)` : ''}${kept.length ? `; ${kept.length} kept from before (approved and playing)` : ''}${silenced.length ? `; ${silenced.length} kept from before (approved, their take muted)` : ''}`,
    ...(left.length ? [`left out: ${left.map(droppedText).join('; ')}`] : []),
  ].join('; ');
  return { moments, kept, silenced, dropped: left, text };
}

/** The takes that play, each with its id (existingMoments): the lead's by section, the rap's by playingKey. */
const playingIds = (takes: Takes) => new Map([...[...takes.lead].map(([segment, a]) => [segment, a.id] as const), ...[...takes.rap].map(([segment, a]) => [playingKey(segment, true), a.id] as const)]);

/** The moments of a run on placed moments (owner 2026-11-29): exactly those placed, each checked (checkPlaced) against
 *  the song's effects (existingMoments: those it overlaps that are pending and off make way) and the placed ones before
 *  it; no language model, no caps, the melody's rules of taste only warning. A refused one is named in the step text
 *  and the result's dropped; the run fails when every one is refused. */
function placeFor(ctx: VocalFxContext, song: Song, takes: Takes, place: readonly VocalFxPlace[]): MomentsFile {
  const lines: Line[] = playingLines(song, takes);
  const replaced = new Set(place.flatMap((p) => (p.replaces !== undefined ? [p.replaces] : [])));
  // an effect rendered again is not in its own way, nor are its alternatives (a re-render never removes them; the web's
  // rerenderPlan agrees)
  const outOfTheWay = new Set([...replaced].flatMap((id) => vocalFxAlternativesOf(song, id).map((a) => a.id)));
  const existing = existingMoments(song, lines, playingIds(takes), outOfTheWay);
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
    ...(p.rap === true ? { rap: true as const } : {}),
  }));
  const allLines = leadAndRapLinesOf(song, (a) => isRapTakePlaying(song, a));
  const wordsOf = (c: Candidate) => momentWords(c, allLines);
  const { accepted, refused } = checkPlaced(asked, lines, song.bpm, existing);
  const left: Dropped[] = refused.map(({ c, why }) => ({ segment: c.segment, words: wordsOf(c), effect: c.effect, why }));
  if (accepted.length === 0) throw new Error(`Add vocal FX could not place ${asked.length === 1 ? 'the effect' : 'any of the effects'}: ${left.map(droppedText).join('; ')}`);
  const position = (c: Candidate) => lines.findIndex((l) => sameLine(l, c));
  const moments = accepted.map(({ c, displaces }, i) =>
    planMoment({ ...c, on: true, rank: i, position: position(c) }, i, lines, song.bpm, artifactOutput(takeOf(takes, c.segment, c.rap === true)).sha256, {
      ...(c.replaces !== undefined ? { replaces: c.replaces } : {}),
      displaces,
      ...rapTrackOf(takes, c),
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

/** The rap words a run lined up, as its result carries them (none: no field). */
const rapWordsOf = (plan: MomentsFile) => (plan.rap !== undefined && plan.rap.aligned.length > 0 ? { rapWords: plan.rap.aligned } : {});

/** The ids of every effect a run keeps: those whose take plays, then those whose take is muted. */
const keptIds = (plan: MomentsFile): string[] => [...plan.kept.map((k) => k.id), ...(plan.silenced ?? [])];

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
export async function runVocalFx(ctx: VocalFxContext): Promise<VocalFxResult> {
  const brain = new Map<StepId, TaskStep>((Object.keys(LABELS) as StepId[]).map((id) => [id, { id, label: LABELS[id], state: 'waiting' }]));
  let service: TaskStep[] = [];
  /** The alignment step shows on a song with a playing rap take (a resumed run: when its moments.json has it). */
  let showAlign = false;
  const publish = () => ctx.setSteps([...(showAlign ? [brain.get('align')!] : []), brain.get('moments')!, ...service, brain.get('store')!]);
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
  /** The rap_align job of this run, recorded beside the fx stage's. */
  let alignJob: string | undefined;
  if (job === undefined) {
    // A fresh start: no step file of an earlier attempt may be taken for this one's (followJob keeps files it has).
    rmSync(ctx.filesDir, { recursive: true, force: true });
    mkdirSync(ctx.filesDir, { recursive: true });
    const takes: Takes = { lead: playingLeadTakes(ctx.input), rap: playingRapTakesBySection(ctx.input) };
    if (takes.lead.size === 0 && takes.rap.size === 0) throw new Error(NO_TAKES);
    // the rap's words are lined up first (rap FX plan, Task R1): the moments are chosen with them
    let rap: RapStep | undefined;
    if (playingRapTakes(ctx.input).length > 0) {
      showAlign = true;
      rap = await run('align', async () => {
        const { step, job: sent } = await alignRapTakes(ctx);
        alignJob = sent;
        return { value: step, text: step.text };
      });
    }
    const place = ctx.options?.place;
    // the moments are chosen on the rap words this run lined up too
    const song = rap === undefined ? ctx.input : withRapWords(ctx.input, rap.aligned);
    const chosen = await run('moments', async () => {
      const value: MomentsFile = { ...(place !== undefined ? placeFor(ctx, song, takes, place) : await chooseFor(ctx, song, takes)), ...(rap !== undefined ? { rap } : {}) };
      writeAtomic(momentsPath, Buffer.from(JSON.stringify(value, null, 2)));
      return { value, text: value.text };
    });
    plan = chosen;
    if (plan.moments.length === 0) {
      // nothing new to render: the result only keeps the kept effects
      const kept = keptIds(plan);
      return run('store', async () => ({ value: VocalFxResultSchema.parse({ patches: [], dropped: plan.dropped, kept, ...rapWordsOf(plan) }), text: 'nothing new to store' }));
    }
    // one section of the fx stage per take: a section's sung take, and its rap take; a band effect (a dropout) has no
    // audio and is not sent (the store step makes its patch)
    const sent = plan.moments.filter((m) => rendered(m.effect));
    const groups = [...new Map(sent.map((m) => [serviceSection(m), { segment: m.segment, rap: m.rapTrack !== undefined }])).entries()];
    /** A section's lead (or rap) take decoded for the service (stereo 44.1 kHz WAV, base64). */
    const decoded = async (segment: string, rapTake: boolean, name: string): Promise<string> => {
      const sha = artifactOutput(takeOf(takes, segment, rapTake)).sha256;
      const src = join(ctx.takesDir, `${sha}.ogg`);
      if (!existsSync(src)) throw new Error(`the ${rapTake ? 'rap' : 'lead'} take of ${segment} (${sha}.ogg) is missing from the takes`);
      const wav = join(ctx.filesDir, `${name}.wav`);
      await decodeToWav(ctx.ffmpegBin, src, wav, 2);
      return readFileSync(wav).toString('base64');
    };
    const sections = [];
    for (const [i, [key, { segment, rap: onRap }]] of groups.entries()) {
      if (ctx.signal.aborted) throw new CancelledError();
      const moments = sent.filter((m) => serviceSection(m) === key);
      // A preview starting before the section plays the previous section's take of the same track there (owner
      // 2026-11-29: the swell's preview started too late), or silence where none plays (null).
      let previous: { audio: string; start_s: number } | null | undefined;
      if (moments.some((m) => STARTS_BEFORE_SECTION.has(m.effect))) {
        const before = sectionBefore(ctx.input, segment);
        if (before === undefined || !(onRap ? takes.rap : takes.lead).has(before)) previous = null;
        else {
          const start_s = sectionStartSec(ctx.input, before) - sectionStartSec(ctx.input, segment);
          if (!(start_s < 0)) throw new Error(`Add vocal FX: the section before ${segment}, ${before}, has no bars, but a ${onRap ? 'rap' : 'lead'} take is on it`);
          previous = { audio: await decoded(before, onRap, `previous-${i}`), start_s };
        }
      }
      sections.push({
        segment: key,
        audio: await decoded(segment, onRap, `take-${i}`),
        moments: moments.map(serviceMoment),
        ...(previous !== undefined ? { previous } : {}),
      });
    }
    if (ctx.signal.aborted) throw new CancelledError();
    // only band effects: nothing for the service to render
    if (sections.length > 0) {
      job = await ctx.client.submit({ stage: 'fx', bpm: ctx.input.bpm, sections });
      ctx.setJobs({ ...(alignJob !== undefined ? { rapAlign: alignJob } : {}), fx: job });
    }
  } else {
    if (!existsSync(momentsPath)) throw new Error(`the task's chosen moments (${momentsPath}) are missing, so the running effects cannot be stored: run Add vocal FX again`);
    plan = MomentsFileSchema.parse(JSON.parse(readFileSync(momentsPath, 'utf8')));
    if (plan.rap !== undefined) {
      showAlign = true;
      brain.set('align', { id: 'align', label: LABELS.align, state: 'done', text: plan.rap.text });
    }
    brain.set('moments', { id: 'moments', label: LABELS.moments, state: 'done', text: plan.text });
    publish();
  }

  let fxJson: Buffer;
  // a run of band effects only (dropouts) submitted no job: the service rendered nothing
  if (job === undefined) fxJson = Buffer.from(JSON.stringify({ patches: [], dropped: [] }));
  else try {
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
    // a band effect (a dropout) was not sent: its patch is its span, with no audio (rap FX plan, Task R4)
    for (const m of plan.moments.filter((x) => !rendered(x.effect))) {
      momentOf(m.id);
      placed.push(m);
      patches.push({
        segment: m.segment,
        takeSha256: m.takeSha256,
        ...(m.rapTrack !== undefined ? { instrument: m.rapTrack } : {}),
        on: m.on,
        fx: { effect: m.effect, mode: VOCAL_FX_MODE[m.effect], startSec: m.wordStartSec, endSec: m.wordEndSec, words: m.words, reason: m.reason, ...(m.group !== undefined ? { group: m.group } : {}) },
      });
    }
    for (const p of fx.patches) {
      if (ctx.signal.aborted) throw new CancelledError();
      const m = momentOf(p.id);
      if (p.segment !== serviceSection(m)) throw new Error(`the vocal service placed the moment ${p.id} in ${p.segment}, but it was asked for in ${serviceSection(m)}`);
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
      placed.push(m);
      patches.push({
        segment: m.segment,
        sha256,
        durationSeconds,
        takeSha256: m.takeSha256,
        ...(m.rapTrack !== undefined ? { instrument: m.rapTrack } : {}),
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
      if (tickedOf(m.effect) < MAX_ON_PER_EFFECT) {
        stillOn.push(m);
        continue;
      }
      const top = plan.moments.find((x) => groupOf(x) === groupOf(m) && x.member === 0);
      if (top === undefined) throw new Error(`the moment ${m.id} is in a group (${m.group}) with no top-ranked moment`);
      notTicked.push(`the ${m.effect} on "${m.words}" in ${sectionLabel(m.segment)} plays in place of the ${top.effect} the vocal service left out, but is not ticked: ${MAX_ON_PER_EFFECT} ${m.effect} effects are ticked already`);
    }
    const ticked = plan.place
      ? new Set<{ readonly effect: VocalFxEffect; readonly position: number }>(placed)
      : tickMoments<{ readonly effect: VocalFxEffect; readonly position: number }>([...plan.kept, ...ranked], (m) => m.position, new Set([...plan.kept, ...stillOn]));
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
    const value = VocalFxResultSchema.parse({ ...(plan.place ? { patches, dropped, added: true } : { patches, dropped, kept: keptIds(plan) }), ...rapWordsOf(plan) });
    return { value, text: [`${patches.length} effects stored`, ...farTexts].join('; ') };
  });
}

/** The song with an Add vocal FX result's patches as its vocal-fx artifacts. A changed song (SongChangedError) when a
 *  take a patch was made from is no longer one of the song's. */
export function vocalFxInto(song: Song, result: VocalFxResult): Song {
  const r = VocalFxResultSchema.parse(result);
  for (const p of r.patches) {
    if (p.instrument !== undefined) {
      // a rap patch: its rap take, made again meanwhile, is gone
      const rap = song.aiArtifacts.some((a) => isRapClip(a) && a.attachedTo.scope === 'segment' && a.attachedTo.segment === p.segment && a.attachedTo.instrument === p.instrument && artifactOutput(a).sha256 === p.takeSha256);
      if (!rap) throw new SongChangedError(`the rap of ${p.segment} was made again (no rap take ${p.takeSha256} any more)`, RAP_CHANGED);
      continue;
    }
    const take = song.aiArtifacts.some(
      (a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === p.segment && a.attachedTo.instrument === 'Vocal' && artifactOutput(a).sha256 === p.takeSha256,
    );
    if (!take) throw new SongChangedError(`the lead take of ${p.segment} was re-sung (no take ${p.takeSha256} any more)`, VOCAL_FX_CHANGED);
  }
  for (const al of r.rapWords ?? []) {
    const take = song.aiArtifacts.some((a) => isRapClip(a) && a.attachedTo.scope === 'segment' && a.attachedTo.segment === al.segment && artifactOutput(a).sha256 === al.takeSha256);
    if (!take) throw new SongChangedError(`the rap of ${al.segment} was made again (no rap take ${al.takeSha256} any more)`, RAP_CHANGED);
  }
  return applyVocalFx(song, r);
}
