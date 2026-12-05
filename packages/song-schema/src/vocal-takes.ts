import { createHash } from 'node:crypto';
import type { Song } from './schemas/song.js';
import type { AIArtifact, AIArtifactOutput } from './schemas/ai-artifact.js';
import { vocalTakeCanonical } from './vocal-take-input.js';
import { isOldStutter, VOCAL_FX_KIND, vocalFxTakeOf } from './vocal-fx.js';

export { SUNG_TAKE_KINDS } from './vocal-take-input.js';

// What a sung take was sung over: tempo, the section's bars with chords, and
// the track's lane in that section. A change to any of these makes the take stale.
export function vocalTakeFingerprint(song: Song, segment: string, track: string): string {
  return createHash('sha256').update(vocalTakeCanonical(song, segment, track), 'utf8').digest('hex');
}

export function isTakeFresh(song: Song, artifact: AIArtifact): boolean {
  const at = artifact.attachedTo;
  if (at.scope !== 'segment' || at.instrument === undefined) {
    throw new Error(`isTakeFresh: artifact "${artifact.id}" is not attached to a segment and instrument`);
  }
  const stored = artifact.conditioning?.hashes?.[0];
  if (stored === undefined) {
    throw new Error(`isTakeFresh: artifact "${artifact.id}" has no conditioning.hashes[0] fingerprint`);
  }
  return stored === vocalTakeFingerprint(song, at.segment, at.instrument);
}

/** Whether a vocal-fx patch plays: ticked on, not an old stutter (isOldStutter), and its take is there, unmuted and
 *  fresh. */
export function isVocalFxPlaying(song: Song, fx: AIArtifact): boolean {
  if (fx.muted === true) return false;
  if (fx.vocalFx === undefined) throw new Error(`isVocalFxPlaying: artifact "${fx.id}" has no vocalFx`);
  if (isOldStutter(fx.vocalFx)) return false;
  const take = vocalFxTakeOf(song, fx);
  if (take === undefined || take.muted === true) return false;
  return isTakeFresh(song, take);
}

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
