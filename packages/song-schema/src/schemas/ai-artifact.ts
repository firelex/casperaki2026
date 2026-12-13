import { PICKUP_MAX_BEATS } from '../pickup.js';
import { z } from 'zod';
import { LufsSchema, Sha256Schema } from './common.js';
import { USER_AUDIO_GROUPS, USER_AUDIO_KIND } from '../user-audio.js';
import { VocalFxSchema, VOCAL_FX_KIND } from '../vocal-fx.js';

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

/** How a section's vocal chops were made (the Vocal chops dialog, owner 2026-12-13: "more creative control", and Edit
 *  vocal chops starts from them: "I don't want to start over"). */
/** The chops' echo spacing in beats, per ChopOptions.delay (the brain renders it; the chops window draws it). */
export const CHOP_ECHO_BEATS = { '1/8': 0.5, '3/16': 0.75, '1/4': 1 } as const;

export const ChopOptionsSchema = z
  .object({
    /** The held syllables sung (indexes into the section's held syllables, in sung order), taking turns. */
    pick: z.array(z.number().int().min(0)).min(1).max(256),
    /** Which riff: 0 the song's own, each other number another. */
    variation: z.number().int().min(0),
    /** The beat gate (the stutter) on. */
    stutter: z.boolean(),
    /** Octave-up blips before a held note: in no riff, some, or every one. */
    blips: z.enum(['none', 'some', 'every']),
    /** A low-pass filter (Hz) over the chops, or none (500 and 250 Hz: steep, the muffled sound). */
    lowpassHz: z.union([z.literal(4000), z.literal(2000), z.literal(1000), z.literal(500), z.literal(250)]).nullable(),
    /** A tempo-synced echo bouncing left and right: every eighth, dotted eighth or quarter note; or none. */
    delay: z.enum(['1/8', '3/16', '1/4']).nullable(),
    /** Only where the lead does not sing (its lines): the chops fill the gaps. */
    gapsOnly: z.boolean(),
    /** The riff an octave lower (-1), as sung (0) or higher (1): chops made in the hour it was offered (owner
     *  2026-12-13, replaced by `fifth`); absent: as sung. */
    octave: z.union([z.literal(-1), z.literal(0), z.literal(1)]).optional(),
    /** The riff a fifth lower (-1), as sung (0) or a fifth higher (1) (owner 2026-12-13), around the sung pitch, still
     *  on the song's scale and chords. Absent in chops made before it: as sung. */
    fifth: z.union([z.literal(-1), z.literal(0), z.literal(1)]).optional(),
    /** The riff's notes: 'scale' neighbouring notes of the song's scale, the chord's nearest note on each beat (owner
     *  2026-12-13: "chord notes on the beat and scale on the rest"); 'chord' the chord's nearest note on every one.
     *  Absent in chops made before it: scale. */
    notes: z.enum(['scale', 'chord']).optional(),
    /** The riff's rhythm (owner 2026-12-13, "a simpler rhythm"): 'riff' syncopated, entering on the and of the beats
     *  with 16th pickups; 'beats' a note on every beat; 'halves' on beats 1 and 3. Absent in chops made before it: riff. */
    rhythm: z.enum(['riff', 'beats', 'halves']).optional(),
    /** Single chops switched off (owner 2026-12-13: "remove or mute individual chops"), by their key (renderChops:
     *  `<section>:<bar>:<onset>`, a blip `…:blip`): muted ones stay listed on the track, removed ones are gone. */
    muted: z.array(z.string().min(1)).max(4096).optional(),
    removed: z.array(z.string().min(1)).max(4096).optional(),
    /** Each chop runs into the start of the next sung word, at the chop's pitch (owner 2026-12-13: the overlap "was
     *  actually quite nice" on Every beat), or is cut clean before it. Absent: on for the 'beats' and 'halves'
     *  rhythms, off for the riff (chopOverlaps). */
    overlap: z.boolean().optional(),
    /** Single chops cut the other way from `overlap`, by key (owner 2026-12-13: "switch this individually on each chop"). */
    overlapFlip: z.array(z.string().min(1)).max(4096).optional(),
  })
  .strict();
export type ChopOptions = z.infer<typeof ChopOptionsSchema>;

/** The section's overlap setting: as chosen, else on for the simple rhythms and off for the riff. */
export function chopsOverlap(options: Pick<ChopOptions, 'overlap' | 'rhythm'>): boolean {
  return options.overlap ?? (options.rhythm === 'beats' || options.rhythm === 'halves');
}

/** Whether the chop `key` runs into the next sung word (ChopOptions.overlap, overlapFlip). */
export function chopOverlaps(options: Pick<ChopOptions, 'overlap' | 'rhythm' | 'overlapFlip'>, key: string): boolean {
  return chopsOverlap(options) !== (options.overlapFlip ?? []).includes(key);
}

/** One chop on a vocal chops clip: its key (as in ChopOptions.muted), where it starts in the clip and how long it is
 *  (seconds), its word. */
export const ChopOnClipSchema = z.object({ key: z.string().min(1), atSec: z.number().min(0), lengthSec: z.number().positive(), word: z.string() }).strict();
export type ChopOnClip = z.infer<typeof ChopOnClipSchema>;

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
      /** Vocal chops made from a sung section to replace its singing (Turn into vocal chops, owner 2026-12-13): the
       *  section's sung takes are silent while this track plays (choppedSections). */
      chopsOf: z.string().min(1).optional(),
      /** With chopsOf: the chops play under the section's singing instead of replacing it (Add vocal chops). */
      chopsWithSinging: z.literal(true).optional(),
      /** With chopsOf: how they were made (absent: chops made before the options were kept). */
      chopsOptions: ChopOptionsSchema.optional(),
      /** With chopsOf: each chop on the clip (removed ones left out), for the track to draw and edit one by one: its key
       *  (as in chopsOptions.muted), where it starts in the clip and how long it is (seconds), its word. Absent: chops
       *  made before single chops could be edited. */
      chopList: z.array(ChopOnClipSchema).optional(),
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

export const TakeLineSchema = z
  .object({
    index: z.number().int().min(0),
    startBeat: z.number().finite(),
    endBeat: z.number().finite(),
    fingerprint: Sha256Schema,
    /** What the line was fitted against when sung, in beats from the section start: the next line's first note, or for
     *  the last line the next sung note after the section (the least over the sections sharing the take); null: nothing
     *  sung after it (no limit). Less room now makes the line out of date; more room does not. */
    fitTo: z.number().finite().nullable(),
    uri: z.string().min(1),
    sha256: Sha256Schema,
    startSample: z.number().int().min(0),
    sampleRate: z.number().int().positive(),
    /** The line's parts (src/line-takes.ts linePartsOf): its lyric lines, split where a rest of MIN_CUT_REST beats or
     *  more lies between them, each with its fingerprint and room, so a re-sing can keep a part unchanged and sing the
     *  rest of the line (absent on lines sung before 2026-12-13). */
    parts: z
      .array(z.object({ startBeat: z.number().finite(), endBeat: z.number().finite(), fingerprint: Sha256Schema, fitTo: z.number().finite().nullable() }).strict())
      .min(1)
      .optional(),
  })
  .strict();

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
    output: AIArtifactOutputSchema,
    attachedTo: AIArtifactAttachmentSchema,
    createdAt: z.string().optional(),
    /** Muted by the user or under a rap (docs/superpowers/specs/2026-11-28-rap-like-singing-design.md): shown, but left
     *  out of playback, render and export. Absent when the take plays. */
    muted: z.boolean().optional(),
    /** A sung take's other versions (docs/superpowers/specs/2026-12-05-vocal-render-design.md): dry (no vocal chain),
     *  loose (as sung, not put on the beat) and looseDry. Only on soulx-vocal takes sung since 2026-12-05. */
    variants: z.object({ dry: AIArtifactOutputSchema, loose: AIArtifactOutputSchema, looseDry: AIArtifactOutputSchema }).partial().strict().optional(),
    /** A sung lead take's lines, each recorded on its own (src/line-takes.ts; docs/superpowers/specs/2026-12-11-line-takes-design.md). */
    lines: z.array(TakeLineSchema).optional(),
    /** A sung take of a section with a pickup (src/pickup.ts, owner 2026-12-13): the take starts this many beats before
     *  its section (a bar); its samples, lines and effects count from the take's start. Absent: it starts with the
     *  section. */
    leadInBeats: z.number().positive().max(PICKUP_MAX_BEATS).optional(),
    /** The gain (dB) the take's lines were matched with when the take was stored; with `lines`. */
    gainDb: z.number().finite().optional(),
    /** The singer a take with `lines` was sung by (a lines re-sing sings with it: a line sung by another voice would not
     *  match the others); with `lines`, and only with them. */
    singerId: z.string().min(1).optional(),
    /** What a vocal-fx artifact does (src/vocal-fx.ts). */
    vocalFx: VocalFxSchema.optional(),
    /** An uploaded vocal's notes as the hum service heard them (seconds from the clip's start, key-snapped MIDI). */
    transcription: z
      .array(z.object({ onsetSec: z.number().min(0), offsetSec: z.number().min(0), midi: z.number().int().min(0).max(127) }).strict())
      .optional(),
  })
  .strict()
  .refine((a) => (a.kind === USER_AUDIO_KIND) === (a.attachedTo.scope === 'track'), 'uploaded tracks (user-audio), and only they, are attached to a track')
  .refine((a) => (a.kind === VOCAL_FX_KIND) === (a.vocalFx !== undefined), 'vocal-fx artifacts, and only they, carry vocalFx')
  .refine((a) => a.kind !== VOCAL_FX_KIND || (a.attachedTo.scope === 'segment' && a.attachedTo.instrument === 'Vocal'), 'a vocal-fx artifact is attached to a section and the Vocal track')
  .refine((a) => a.transcription === undefined || a.kind === USER_AUDIO_KIND, 'only uploaded tracks carry a transcription')
  .refine((a) => a.lines === undefined || (a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.instrument === 'Vocal'), 'only a SoulX take of the Vocal track carries lines')
  .refine((a) => a.lines === undefined || a.gainDb !== undefined, 'a take with lines records its gainDb')
  .refine((a) => (a.lines === undefined) === (a.singerId === undefined), 'a take with lines, and only it, records its singerId')
  .refine((a) => a.variants === undefined || a.kind === 'soulx-vocal', 'only SoulX takes carry variants')
  .refine((a) => a.leadInBeats === undefined || (a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment'), 'only a SoulX take of a section starts before it')
  .refine((a) => a.variants === undefined || a.variants.dry !== undefined, 'a take with variants has its dry version')
  .refine(
    (a) => a.variants === undefined || (a.variants.loose === undefined) === (a.variants.looseDry === undefined),
    'a take has its loose and looseDry versions together, or neither',
  )
  .refine((a) => a.vocalFx?.approved !== true || a.muted !== true, 'an approved vocal effect is never muted');
export type AIArtifact = z.infer<typeof AIArtifactSchema>;
