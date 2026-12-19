import { z } from 'zod';
import { SCHEMA_VERSION } from '../version.js';
import { BpmSchema } from './common.js';
import { ArrangementSchema } from './arrangement.js';
import { SongStructureSchema } from './structure.js';
import { InstrumentDefinitionSchema } from './instrument-def.js';
import { AIArtifactSchema } from './ai-artifact.js';
import { beatsPerBar, pulsesPerBar, StoredTimeSignatureSchema, type StoredTimeSignature } from '../time-signature.js';

export const GeneratorBlockSchema = z
  .object({
    name: z.string().optional(),
    version: z.string().optional(),
    seed: z.union([z.number().int(), z.string()]).optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .partial();
export type GeneratorBlock = z.infer<typeof GeneratorBlockSchema>;

// `patterns` is the brain's core-pattern library blob. For v1 we accept it
// verbatim as `unknown` and round-trip it; modelling it fully belongs to
// the music-theory/arrangement packages in Phase 3.
export const PatternsBlobSchema = z.array(z.unknown()).optional();
export type PatternsBlob = z.infer<typeof PatternsBlobSchema>;

export const SongSchema = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION).default(SCHEMA_VERSION),

    title: z.string().optional(),
    key: z.string().min(1),
    bpm: BpmSchema,
    /** The metre (time-signature.ts StoredTimeSignatureSchema), written only for a metre of three beats a bar; absent
     *  is four beats a bar, and it is never written for that. Read it with timeSignatureOf(song). */
    timeSignature: StoredTimeSignatureSchema.optional(),
    genre: z.string().optional(),
    producer: z.string().optional(),

    songStructure: SongStructureSchema,
    arrangement: ArrangementSchema,
    patterns: PatternsBlobSchema,

    instrumentDefinitions: z.array(InstrumentDefinitionSchema).default([]),
    aiArtifacts: z.array(AIArtifactSchema).default([]),
    /** The track list's order as the user dragged it (track names); tracks not listed follow by their kind. */
    trackOrder: z.array(z.string().min(1)).optional(),

    generator: GeneratorBlockSchema.optional(),

    /** The sung vocals' saved switches (docs/superpowers/specs/2026-12-05-vocal-render-design.md). tightening: play
     *  the takes put on the beat (true) or as sung (false; takes that have an as-sung version). Absent: on. */
    vocals: z.object({ tightening: z.boolean() }).strict().optional(),

    /** The engine's random seeds for this song (velocity and timing variation), kept so it renders as approved
     *  (owner 2026-12-02: "I'd like to be able to render this song as rendered"). With them the engine draws its
     *  variation as the engine of that render did, from one song-wide stream each; without them it seeds each
     *  instrument's section on its own. Values are the engine's 48-bit seeds. */
    renderSeeds: z
      .object({
        main: z.number().int().min(1).max(2 ** 48 - 1),
        velocity: z.number().int().min(1).max(2 ** 48 - 1),
        timing: z.number().int().min(1).max(2 ** 48 - 1),
      })
      .strict()
      .optional(),
  })
  // Canonical Song is strict. Adapters absorb unknown fields and report them
  // via diagnostics rather than letting them slip through.
  .strict()
  .superRefine(checkMetre);
export type Song = z.infer<typeof SongSchema>;

type BarsLike = readonly { readonly chords?: readonly string[]; readonly notes?: Readonly<Record<string, unknown>> }[];

/**
 * A song with a stored metre has bars that fit it: every bar's chords one per pulse (pulsesPerBar) and every note
 * inside its bar (a beat key below the bar's beats; a negative pickup key only in bar 0, at most a bar before it).
 * Songs without one (four beats a bar) are not checked: their saved files have no count rule, and one could reject
 * them.
 */
function checkMetre(song: { timeSignature?: StoredTimeSignature; songStructure: readonly { readonly bars: BarsLike }[]; arrangement: Readonly<Record<string, { readonly overrides: Readonly<Record<string, { readonly bars?: BarsLike }>> }>> }, ctx: z.RefinementCtx): void {
  const ts = song.timeSignature;
  if (ts === undefined) return;
  const beats = beatsPerBar(ts);
  const pulses = pulsesPerBar(ts);
  const checkChords = (chords: readonly string[] | undefined, path: (string | number)[]) => {
    if (chords !== undefined && chords.length !== pulses) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: `a ${ts} bar needs ${pulses} chords (one per pulse), this one has ${chords.length}` });
    }
  };
  song.songStructure.forEach((seg, si) => seg.bars.forEach((bar, bi) => checkChords(bar.chords, ['songStructure', si, 'bars', bi, 'chords'])));
  for (const [segment, payload] of Object.entries(song.arrangement)) {
    for (const [track, override] of Object.entries(payload.overrides)) {
      (override.bars ?? []).forEach((bar, bi) => {
        const path = ['arrangement', segment, 'overrides', track, 'bars', bi];
        checkChords(bar.chords, [...path, 'chords']);
        for (const key of Object.keys(bar.notes ?? {})) {
          const beat = Number.parseFloat(key);
          const inBar = beat >= 0 ? beat < beats : bi === 0 && beat >= -beats;
          if (!inBar) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [...path, 'notes', key],
              message: `a ${ts} bar has ${beats} beats: a note at beat ${key} of bar ${bi + 1} is outside it (only bar 1 may hold a pickup, up to a bar before)`,
            });
          }
        }
      });
    }
  }
}
