// The sung vocals' Tightening and Dry switches (docs/superpowers/specs/2026-12-05-vocal-render-design.md): which
// version of a sung take plays. Browser-safe (the web imports it).
import type { Song } from './schemas/song.js';
import type { AIArtifact, AIArtifactOutput } from './schemas/ai-artifact.js';
import { VOCAL_FX_KIND } from './vocal-fx.js';

/** Whether the sung takes play put on the beat (the saved switch; absent: on). */
export function isTighteningOn(song: Song): boolean {
  return song.vocals?.tightening ?? true;
}

/** The version of a sung take that plays (docs/superpowers/specs/2026-12-05-vocal-render-design.md): as sung when
 *  tightening is off, without the vocal chain when `dry` (the listening switch). A take without the version asked
 *  for plays its stored one: songs where only some sections were sung since the versions exist must still play,
 *  and the buttons say when nothing can change (vocalSwitchesAvailable). With tightening off, a take that has only a
 *  dry version (a genre that is never put on the beat) plays that when dry. */
export function takeOutputAsHeard(song: Song, take: AIArtifact, o: { dry: boolean }): AIArtifactOutput {
  const v = take.variants;
  if (v === undefined) return take.output;
  if (!isTighteningOn(song) && v.loose !== undefined) return (o.dry ? v.looseDry : v.loose) ?? take.output;
  if (o.dry) return v.dry ?? take.output;
  return take.output;
}

/** Whether the two vocal switches can change anything: some unmuted lead SoulX take has an as-sung version
 *  (tightening) or a dry one (dry). */
export function vocalSwitchesAvailable(song: Song): { tightening: boolean; dry: boolean } {
  const leads = song.aiArtifacts.filter(
    (a) => a.kind === 'soulx-vocal' && a.muted !== true && a.attachedTo.scope === 'segment' && a.attachedTo.instrument === 'Vocal',
  );
  return { tightening: leads.some((a) => a.variants?.loose !== undefined), dry: leads.some((a) => a.variants?.dry !== undefined) };
}

/** The song as the Dry switch plays it (docs/superpowers/specs/2026-12-05-vocal-render-design.md): every sung take its
 *  dry version (as takeOutputAsHeard picks it, so tightening still applies) with no other versions left, and no vocal
 *  FX patches. For listening only: never saved, rendered or exported. */
export function dryVocals(song: Song): Song {
  return {
    ...song,
    aiArtifacts: song.aiArtifacts
      .filter((a) => a.kind !== VOCAL_FX_KIND)
      .map((a) => {
        if (a.variants === undefined) return a;
        const { variants: _, ...rest } = a;
        return { ...rest, output: takeOutputAsHeard(song, a, { dry: true }) };
      }),
  };
}
