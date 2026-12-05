import { z } from 'zod';
import { SCHEMA_VERSION } from '../version.js';
import { BpmSchema } from './common.js';
import { ArrangementSchema } from './arrangement.js';
import { SongStructureSchema } from './structure.js';
import { InstrumentDefinitionSchema } from './instrument-def.js';
import { AIArtifactSchema } from './ai-artifact.js';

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
  .strict();
export type Song = z.infer<typeof SongSchema>;
