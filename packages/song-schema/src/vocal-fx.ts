import { z } from 'zod';
import { Sha256Schema } from './schemas/common.js';
import type { Song } from './schemas/song.js';
import type { AIArtifact } from './schemas/ai-artifact.js';
import { ACE_LAYER_KIND, aceInstrumentOfTrack } from './ace-layer.js';
import { artifactOutput } from './artifact-output.js';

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
  // docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md
  'wordStutter',
  'echo',
  'reverbThrow',
  // docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md: the delay throw's echoes on the line's last word's last
  // note only ("Delay (last syllable)"), and a wet-only big reverb rising over some words, the song's title above all
  // ("Reverb bloom")
  'syllableDelay',
  'reverbBloom',
  // the plan's Task P (owner 2026-11-29, demo G2): the lead-in stutter's beat before the word, its slices a 1/16 note
  // long and bounced hard left and right ("Ping-pong stutter")
  'pingPongStutter',
  // the rap FX plan's Task R3 (docs/superpowers/plans/2026-12-01-rap-fx.md), rap only: the line's last word doubled
  // twice hard left and right, late and detuned ("Rhyme stack"); a word an octave down in the centre ("Low double"); the
  // last half bar of a rap section rolled on 1/16 notes into the section end ("Beat repeat")
  'rhymeStack',
  'lowDouble',
  'beatRepeat',
  // the rap FX plan's Task R4: the whole band drops out from the last word before a chorus to the chorus ("Dropout"),
  // over a sung lead's word or a rapped one; no audio of its own (mode band)
  'dropout',
] as const;
export type VocalFxEffect = (typeof VOCAL_FX_EFFECTS)[number];

/** replace: the patch plays instead of the take under it; add: it plays on top of the take; band (Task R4): no audio of
 *  its own, the engine adapter lowers every lane but the vocal ones (isVocalLane) over its span. The lead-in stutter was
 *  a replace effect until the add-on design: see isOldStutter. */
export const VOCAL_FX_MODES = ['replace', 'add', 'band'] as const;
export type VocalFxMode = (typeof VOCAL_FX_MODES)[number];
export const VOCAL_FX_MODE: Record<VocalFxEffect, VocalFxMode> = {
  hardTune: 'replace',
  delayThrow: 'add',
  stutter: 'add',
  telephone: 'replace',
  underwater: 'replace',
  reverseSwell: 'add',
  tapeStop: 'replace',
  wordStutter: 'replace',
  echo: 'add',
  reverbThrow: 'add',
  syllableDelay: 'add',
  reverbBloom: 'add',
  pingPongStutter: 'add',
  rhymeStack: 'add',
  lowDouble: 'add',
  beatRepeat: 'replace',
  dropout: 'band',
};

/** The backing-vocal tracks Sing fills ("Backing vocals 1" and "Backing vocals 2"), as the brain's BACKING_TRACKS. */
export const BACKING_VOCAL_TRACKS = ['Backing vocals 1', 'Backing vocals 2'] as const;

/** Whether the section's backing vocals are silent while the effect plays on the lead (owner 2026-11-29: a telephone
 *  or underwater line is lost under backings singing the same words). The engine adapter cuts every backing take of the
 *  section over the patch's span (startSec to endSec) with FX_XFADE_SEC fades at both edges. Only replace effects. */
export const VOCAL_FX_SILENCES_BACKINGS: Record<VocalFxEffect, boolean> = {
  hardTune: false,
  delayThrow: false,
  stutter: false,
  telephone: true,
  underwater: true,
  reverseSwell: false,
  tapeStop: false,
  wordStutter: false,
  echo: false,
  reverbThrow: false,
  syllableDelay: false,
  reverbBloom: false,
  pingPongStutter: false,
  rhymeStack: false,
  lowDouble: false,
  beatRepeat: false,
  dropout: false,
};

/** What the Vocal FX list says on an effect that silences the backings (VOCAL_FX_SILENCES_BACKINGS). */
export const BACKINGS_SILENT_NOTE = 'Backing vocals are silent under it';

/** A lead-in stutter made when it replaced the take (before the add-on design made it an add effect): it still parses,
 *  so songs that hold one load, but it never plays (isVocalFxPlaying) and its row says why (OLD_STUTTER_VOCAL_FX). */
export function isOldStutter(v: { readonly effect: VocalFxEffect; readonly mode: VocalFxMode }): boolean {
  return v.effect === 'stutter' && v.mode === 'replace';
}

/** Why an old stutter (isOldStutter) does not play. */
export const OLD_STUTTER_VOCAL_FX = 'This stutter was made before stutters changed: run Add vocal FX again.';

/** Crossfade at each edge of a replace patch (seconds). */
export const FX_XFADE_SEC = 0.01;

export const VocalFxSchema = z
  .object({
    effect: z.enum(VOCAL_FX_EFFECTS),
    mode: z.enum(VOCAL_FX_MODES),
    /** Seconds from the section start where the patch clip plays, without handles (negative: a reverse swell rising into a word on beat 0). */
    startSec: z.number().finite(),
    endSec: z.number().finite(),
    words: z.string(),
    reason: z.string(),
    previewSha256: Sha256Schema.optional(),
    /** An add effect only: where its preview (and the take heard "without" it) ends, seconds from the section start:
     *  the end of the patch or of the sung word, whichever is later (a reverse swell's patch ends where its word starts).
     *  Always written for a new add effect; an add effect made before it has none (it still plays: the clip does not
     *  use it), and its previews are refused (OLD_VOCAL_FX_PREVIEW). */
    previewEndSec: z.number().finite().optional(),
    /** An add effect only: where its preview (and the take heard "without" it) starts, seconds from the section start:
     *  the patch's start, or an echo's copied words, which come before it. Negative for a patch starting before the
     *  section (a reverse swell, a lead-in stutter: owner 2026-11-29), its preview then playing the previous section's
     *  take before 0 (silence where none sang). Effects made before 2026-11-29 have 0 there (their previews were cut at
     *  the section start). Written with previewEndSec for a new add effect; one made before it has none, and its
     *  preview starts at the patch's start (not before 0), as such previews were made. */
    previewStartSec: z.number().finite().optional(),
    /** An add effect only: the audio of its preview's span without the effect (stored as vocal-take:<sha256>.ogg), the
     *  same take audio its preview mixes the patch into (the previous section's before 0). Written for every new add
     *  effect; required for a preview starting before the section, which the take alone cannot play. One made before
     *  it has none, and "without" is cut from its take. */
    previewWithoutSha256: Sha256Schema.optional(),
    /** The person approved the effect (owner 2026-11-29): it plays (is never muted) and every later run of Add vocal FX
     *  keeps it. Absent: a suggestion (pending), which the next run replaces. A rejected one is removed (rejectVocalFx). */
    approved: z.literal(true).optional(),
    /** Alternatives at one position (docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md): the artifacts of a
     *  section with the same group are other effects at the same place, of which at most one plays (setVocalFxOn and
     *  approveVocalFx keep it so). Absent: a group of its own (every effect made before alternatives). */
    group: z.string().min(1).optional(),
  })
  .strict()
  .refine((f) => f.endSec > f.startSec, 'endSec must be greater than startSec')
  .refine((f) => f.mode === VOCAL_FX_MODE[f.effect] || isOldStutter(f), 'mode must match the effect (VOCAL_FX_MODE)')
  .refine((f) => f.mode === 'add' || f.previewEndSec === undefined, 'previewEndSec is only for an add effect')
  .refine((f) => f.previewEndSec === undefined || f.previewEndSec >= f.endSec, 'previewEndSec must not be before endSec')
  .refine((f) => f.mode === 'add' || f.previewStartSec === undefined, 'previewStartSec is only for an add effect')
  .refine((f) => f.previewStartSec === undefined || f.previewEndSec !== undefined, 'previewStartSec needs previewEndSec')
  .refine((f) => f.previewStartSec === undefined || f.previewEndSec === undefined || f.previewStartSec < f.previewEndSec, 'previewStartSec must be before previewEndSec')
  .refine((f) => f.mode === 'add' || f.previewWithoutSha256 === undefined, 'previewWithoutSha256 is only for an add effect')
  .refine((f) => f.previewStartSec === undefined || f.previewStartSec >= 0 || f.previewWithoutSha256 !== undefined, 'a preview starting before the section (negative previewStartSec) needs previewWithoutSha256')
  // a band effect (a dropout) has no audio, so nothing to preview: its row says "Hear it in the song"
  .refine((f) => f.mode !== 'band' || f.previewSha256 === undefined, 'a band effect (a dropout) has no preview (previewSha256)');
export type VocalFx = z.infer<typeof VocalFxSchema>;

/** Why an add effect made before previews ran to the word's end (no previewEndSec) has no previews. */
export const OLD_VOCAL_FX_PREVIEW = "This effect was made before previews ran to the word's end: run Add vocal FX again to hear it here.";

/** What a band effect's row says instead of its previews (it has no audio of its own: Task R4). */
export const BAND_FX_LISTEN = 'Hear it in the song';
/** What a band effect's row says it does (coordinator's ruling, Task R4: the engine cannot lower the shared transition
 *  track or the noise risers, and they lead into the chorus anyway). */
export const BAND_FX_NOTE = 'The band drops out; risers and transition sounds keep playing.';

export function vocalFxOf(song: Song): AIArtifact[] {
  return song.aiArtifacts.filter((a) => a.kind === VOCAL_FX_KIND);
}

/** The vocal effect `id` and its alternatives (the effects of its section with the same `vocalFx.group`), in the song's
 *  order; the effect alone when it has no group. A re-render leaves them all out of its way (the web's rerenderPlan and
 *  the brain's place run), so it never removes its own alternatives. Errors name an id that is not a vocal effect. */
export function vocalFxAlternativesOf(song: Song, id: string): AIArtifact[] {
  const all = vocalFxOf(song);
  const a = all.find((x) => x.id === id);
  if (a === undefined) throw new Error(`"${id}" is not a vocal effect of the song`);
  if (a.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${id}" has no vocalFx`);
  if (a.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${id}" is not attached to a section`);
  const group = a.vocalFx.group;
  if (group === undefined) return [a];
  const segment = a.attachedTo.segment;
  return all.filter((x) => x.attachedTo.scope === 'segment' && x.attachedTo.segment === segment && x.vocalFx?.group === group);
}

/** Whether a vocal-fx patch is on the rap (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R2): attached to a rap
 *  track ("Rap", or "ACE Rap" on songs rapped before 2026-11-28) rather than the lead's Vocal. */
export function isRapFx(fx: AIArtifact): boolean {
  const at = fx.attachedTo;
  if (at.scope !== 'segment') throw new Error(`isRapFx: artifact "${fx.id}" is not attached to a segment`);
  return at.instrument !== undefined && aceInstrumentOfTrack(at.instrument) === 'rap';
}

/** The take a patch was made from, by the audio hash the patch recorded: the soulx-vocal take on its section and Vocal,
 *  or for a rap patch (isRapFx) the rap take (ace-step-conditioned) on its section and rap track. */
export function vocalFxTakeOf(song: Song, fx: AIArtifact): AIArtifact | undefined {
  const at = fx.attachedTo;
  if (at.scope !== 'segment') throw new Error(`vocalFxTakeOf: artifact "${fx.id}" is not attached to a segment`);
  const sha = fx.conditioning?.hashes?.[0];
  if (sha === undefined) throw new Error(`vocalFxTakeOf: artifact "${fx.id}" has no conditioning.hashes[0] (its take's audio hash)`);
  const kind = isRapFx(fx) ? ACE_LAYER_KIND : 'soulx-vocal';
  const track = isRapFx(fx) ? at.instrument : 'Vocal';
  return song.aiArtifacts.find(
    (a) =>
      a.kind === kind &&
      a.attachedTo.scope === 'segment' &&
      a.attachedTo.segment === at.segment &&
      a.attachedTo.instrument === track &&
      artifactOutput(a).sha256 === sha,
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
