import { z } from 'zod';
import { Sha256Schema } from './schemas/common.js';
import type { Song } from './schemas/song.js';
import type { AIArtifact } from './schemas/ai-artifact.js';

// "Add vocal FX": word-painting effects on the lead vocal, stored as short audio patches that play over a sung take
// (docs/superpowers/specs/2026-11-29-vocal-fx-design.md).
// No node:crypto here (the web app imports this file: '@casperaki/song-schema/vocal-fx'); isVocalFxPlaying, which
// hashes the take's fingerprint, is in vocal-takes.ts.
export const VOCAL_FX_KIND = 'vocal-fx';

export const VOCAL_FX_EFFECTS = [
  'hardTune',
  'delayThrow',
  'stutter',
  'telephone',
  'underwater',
  'reverseSwell',
  'tapeStop',
] as const;
export type VocalFxEffect = (typeof VOCAL_FX_EFFECTS)[number];

/** replace: the patch plays instead of the take under it; add: it plays on top of the take. */
export const VOCAL_FX_MODE: Record<VocalFxEffect, 'replace' | 'add'> = {
  hardTune: 'replace',
  delayThrow: 'add',
  stutter: 'replace',
  telephone: 'replace',
  underwater: 'replace',
  reverseSwell: 'add',
  tapeStop: 'replace',
};

/** Crossfade at each edge of a replace patch (seconds). */
export const FX_XFADE_SEC = 0.01;

export const VocalFxSchema = z
  .object({
    effect: z.enum(VOCAL_FX_EFFECTS),
    mode: z.enum(['replace', 'add']),
    /** Seconds from the section start where the patch clip plays, without handles (negative: a reverse swell rising into a word on beat 0). */
    startSec: z.number().finite(),
    endSec: z.number().finite(),
    words: z.string(),
    reason: z.string(),
    previewSha256: Sha256Schema.optional(),
    /** An add effect only: where its preview (and the take heard "without" it) ends, seconds from the section start:
     *  the end of the patch or of the sung word, whichever is later (a reverse swell's patch ends where its word starts). */
    previewEndSec: z.number().finite().optional(),
  })
  .strict()
  .refine((f) => f.endSec > f.startSec, 'endSec must be greater than startSec')
  .refine((f) => f.mode === VOCAL_FX_MODE[f.effect], 'mode must match the effect (VOCAL_FX_MODE)')
  .refine((f) => (f.mode === 'add') === (f.previewEndSec !== undefined), 'previewEndSec is required for an add effect and only for one')
  .refine((f) => f.previewEndSec === undefined || f.previewEndSec >= f.endSec, 'previewEndSec must not be before endSec');
export type VocalFx = z.infer<typeof VocalFxSchema>;

export function vocalFxOf(song: Song): AIArtifact[] {
  return song.aiArtifacts.filter((a) => a.kind === VOCAL_FX_KIND);
}

/** The sung take a patch was made from: the soulx-vocal take on its section and Vocal whose audio hash the patch recorded. */
export function vocalFxTakeOf(song: Song, fx: AIArtifact): AIArtifact | undefined {
  const at = fx.attachedTo;
  if (at.scope !== 'segment') throw new Error(`vocalFxTakeOf: artifact "${fx.id}" is not attached to a segment`);
  const sha = fx.conditioning?.hashes?.[0];
  if (sha === undefined) throw new Error(`vocalFxTakeOf: artifact "${fx.id}" has no conditioning.hashes[0] (its take's audio hash)`);
  return song.aiArtifacts.find(
    (a) =>
      a.kind === 'soulx-vocal' &&
      a.attachedTo.scope === 'segment' &&
      a.attachedTo.segment === at.segment &&
      a.attachedTo.instrument === 'Vocal' &&
      a.output.sha256 === sha,
  );
}

/** Start of a section in seconds (every bar is 4 beats), as the engine's Resolver.buildSegments computes it. */
export function sectionStartSec(song: Song, segment: string): number {
  let beats = 0;
  for (const s of song.songStructure) {
    if (s.name === segment) return beats * (60 / song.bpm);
    beats += s.bars.length * 4;
  }
  throw new Error(`sectionStartSec: the song has no section "${segment}"`);
}
