import { z } from 'zod';
import { LufsSchema, Sha256Schema } from './common.js';
import { USER_AUDIO_GROUPS, USER_AUDIO_KIND } from '../user-audio.js';
import { VocalFxSchema, VOCAL_FX_KIND } from '../vocal-fx.js';
import { ACE_LAYER_KIND, aceInstrumentOfTrack } from '../ace-layer.js';

export const AIArtifactKindSchema = z.enum([
  'ace-step-conditioned',
  'soulx-vocal',
  'yue2-vocal',
  'sam-stem',
  'matchering-master',
  // An uploaded or recorded track (src/user-audio.ts).
  'user-audio',
  // A word-painting effect patch over a sung take (src/vocal-fx.ts).
  'vocal-fx',
]);
export type AIArtifactKind = z.infer<typeof AIArtifactKindSchema>;

export const AIArtifactAttachmentSchema = z.union([
  z.object({ scope: z.literal('song') }),
  z.object({
    scope: z.literal('segment'),
    segment: z.string(),
    instrument: z.string().optional(),
  }),
  // An uploaded track (src/user-audio.ts): one clip from startSec (seconds from the song's start, may be negative)
  // through a group bus; bpm is the tempo it was added at.
  z
    .object({
      scope: z.literal('track'),
      instrument: z.string().min(1),
      group: z.enum(USER_AUDIO_GROUPS),
      startSec: z.number().finite(),
      bpm: z.number().positive(),
      /** Trimmed (dragging an edge): how far into the file it starts and how long it plays (absent: untrimmed). */
      offsetSec: z.number().min(0).optional(),
      lengthSec: z.number().positive().optional(),
      /** Linear fade-in and fade-out (seconds; absent: none). */
      fadeInSec: z.number().min(0).optional(),
      fadeOutSec: z.number().min(0).optional(),
    })
    .strict(),
]);
export type AIArtifactAttachment = z.infer<typeof AIArtifactAttachmentSchema>;

export const AIArtifactOutputSchema = z.object({
  uri: z.string(),
  sha256: Sha256Schema,
  lufs: LufsSchema.optional(),
  durationSeconds: z.number().nonnegative().optional(),
});
export type AIArtifactOutput = z.infer<typeof AIArtifactOutputSchema>;

/** A rap take's word as aligned to its audio (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R1): seconds from the
 *  section start (where the take starts), `line` the rap line it is on (0-based, the section's rap lyrics). */
export const RapWordSchema = z
  .object({
    text: z.string().min(1),
    startSec: z.number().finite().min(0),
    endSec: z.number().finite(),
    line: z.number().int().min(0),
  })
  .strict()
  .refine((w) => w.endSec > w.startSec, 'a rap word ends after it starts');
export type RapWord = z.infer<typeof RapWordSchema>;

/** Rap words in lyric order: starts and lines never go back. */
const RapWordsSchema = z
  .array(RapWordSchema)
  .min(1)
  .refine((ws) => ws.every((w, i) => i === 0 || (w.startSec >= ws[i - 1]!.startSec && w.line >= ws[i - 1]!.line)), 'rap words are in lyric order: their starts and lines never go back');

/** A take on a rap track ("Rap", or "ACE Rap" on songs rapped before 2026-11-28). */
const isRapTake = (a: { kind: string; attachedTo: { scope: string; instrument?: string } }) =>
  a.kind === ACE_LAYER_KIND && a.attachedTo.scope === 'segment' && a.attachedTo.instrument !== undefined && aceInstrumentOfTrack(a.attachedTo.instrument) === 'rap';

export const AIArtifactSchema = z
  .object({
    id: z.string().min(1),
    kind: AIArtifactKindSchema,
    modelId: z.string(),
    modelVersion: z.string(),
    seed: z.union([z.number().int(), z.string()]).optional(),
    prompt: z.string().optional(),
    adapterVersion: z.string().optional(),
    conditioning: z
      .object({
        renderIds: z.array(z.string()).optional(),
        stemIds: z.array(z.string()).optional(),
        hashes: z.array(Sha256Schema).optional(),
      })
      .partial()
      .optional(),
    /** The artifact's audio. Every artifact has one but a band vocal effect (a dropout: vocal-fx.ts), which has no
     *  audio of its own. Read it with artifactOutput, which names an artifact without one. */
    output: AIArtifactOutputSchema.optional(),
    attachedTo: AIArtifactAttachmentSchema,
    createdAt: z.string().optional(),
    /** Muted by the user or under a rap (docs/superpowers/specs/2026-11-28-rap-like-singing-design.md): shown, but left
     *  out of playback, render and export. Absent when the take plays. */
    muted: z.boolean().optional(),
    /** What a vocal-fx artifact does (src/vocal-fx.ts). */
    vocalFx: VocalFxSchema.optional(),
    /** An uploaded vocal's notes as the hum service heard them (seconds from the clip's start, key-snapped MIDI). */
    transcription: z
      .array(z.object({ onsetSec: z.number().min(0), offsetSec: z.number().min(0), midi: z.number().int().min(0).max(127) }).strict())
      .optional(),
    /** A rap take's words lined up with its audio (Add vocal FX). They belong to this artifact's output: a take the
     *  Rap task makes again is a new artifact, without them. */
    rapWords: RapWordsSchema.optional(),
    /** A rap take's lines as it was rapped (one per rap line): the words its audio says, even after the song's rap
     *  lyrics are edited. Takes rapped before 2026-12-01 have none. */
    rapLines: z.array(z.string().regex(/\S/u, 'a rap line has words (not only spaces)')).min(1).optional(),
  })
  .strict()
  .refine((a) => (a.kind === USER_AUDIO_KIND) === (a.attachedTo.scope === 'track'), 'uploaded tracks (user-audio), and only they, are attached to a track')
  .refine((a) => (a.kind === VOCAL_FX_KIND) === (a.vocalFx !== undefined), 'vocal-fx artifacts, and only they, carry vocalFx')
  .refine((a) => (a.vocalFx?.mode === 'band') === (a.output === undefined), 'every artifact has its audio (output) but a band vocal effect (a dropout), which has none')
  // the lead's effects on Vocal; the rap's on its rap track (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R2)
  .refine(
    (a) => a.kind !== VOCAL_FX_KIND || (a.attachedTo.scope === 'segment' && (a.attachedTo.instrument === 'Vocal' || (a.attachedTo.instrument !== undefined && aceInstrumentOfTrack(a.attachedTo.instrument) === 'rap'))),
    'a vocal-fx artifact is attached to a section and the Vocal track or a rap track',
  )
  .refine((a) => a.transcription === undefined || a.kind === USER_AUDIO_KIND, 'only uploaded tracks carry a transcription')
  .refine((a) => a.rapWords === undefined || isRapTake(a), 'only a rap take (an ace-step-conditioned clip on the Rap track) carries rap words')
  .refine((a) => a.rapLines === undefined || isRapTake(a), 'only a rap take (an ace-step-conditioned clip on the Rap track) keeps the lines it was rapped from')
  .refine((a) => a.vocalFx?.approved !== true || a.muted !== true, 'an approved vocal effect is never muted');
export type AIArtifact = z.infer<typeof AIArtifactSchema>;

