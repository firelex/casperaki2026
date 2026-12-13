// Uploaded and recorded tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the user's own
// audio, stored once as <sha256>.ogg in the takes directory and played as one clip from `startSec` (seconds from the
// song's start; may be negative, the part before the song is not heard) through the group bus the user chose. A vocal
// keeps its transcribed notes on the artifact. The clip is fresh while the song's tempo is the one it was added at
// (no time-stretching yet). No node imports: browsers import this file.

import type { AIArtifact, ChopOnClip, ChopOptions } from './schemas/ai-artifact.js';
import type { Song } from './schemas/song.js';
import { trackOfLane } from './vocal-lanes.js';

/** The AI artifact kind of an uploaded or recorded track. */
export const USER_AUDIO_KIND = 'user-audio';

/** The group buses of the mix (mix-config.json's rack chains, without the master and the effect returns), in rack
 *  order: what an uploaded track can play through. */
export const USER_AUDIO_GROUPS = [
  'fx',
  'kicks',
  'drums',
  'percussion',
  'bass',
  'keys',
  'synths',
  'leadSynths',
  'acousticGuitars',
  'electricGuitars',
  'orchestral',
  'vocals',
] as const;
export type UserAudioGroup = (typeof USER_AUDIO_GROUPS)[number];

/** The engine instrument type an uploaded track plays as in each group: one mix-config.json routes to that group,
 *  with no per-type send changes where the group has one, so the lane gets the group's standard level and sends. */
export const USER_AUDIO_GROUP_TYPES: Readonly<Record<UserAudioGroup, string>> = {
  fx: 'fxOther',
  kicks: 'kickDrumsElectronic',
  drums: 'clapsSnapsClapsElectronic',
  percussion: 'percussionMiscAcousticHigh',
  bass: 'bassesElectric',
  keys: 'keysElectronicPiano',
  synths: 'synthsArpeggiated',
  leadSynths: 'leadSynthsSoft',
  acousticGuitars: 'acousticGuitars12StringStereo',
  electricGuitars: 'electricGuitarsStratDriveStereo',
  orchestral: 'orchestralCelloLegato',
  vocals: 'vocalsLaSinger',
};

export interface UserAudioAttachment {
  readonly scope: 'track';
  readonly instrument: string;
  readonly group: UserAudioGroup;
  readonly startSec: number;
  readonly bpm: number;
  readonly offsetSec?: number;
  readonly lengthSec?: number;
  readonly fadeInSec?: number;
  readonly fadeOutSec?: number;
}

/** The part of its file an uploaded track plays: from `startSec` in the song, the file from `offsetSec` for
 *  `lengthSec`, with its fades (an untrimmed track: the whole file, no fades). */
export interface UserAudioWindow {
  readonly startSec: number;
  readonly offsetSec: number;
  readonly lengthSec: number;
  readonly fadeInSec: number;
  readonly fadeOutSec: number;
}

/** An uploaded track's window (throws without the file's duration). */
export function userAudioWindow(a: AIArtifact & { attachedTo: UserAudioAttachment }): UserAudioWindow {
  const duration = a.output.durationSeconds;
  if (duration === undefined) throw new Error(`the uploaded track "${a.attachedTo.instrument}" has no duration`);
  const at = a.attachedTo;
  const offsetSec = at.offsetSec ?? 0;
  return { startSec: at.startSec, offsetSec, lengthSec: at.lengthSec ?? duration - offsetSec, fadeInSec: at.fadeInSec ?? 0, fadeOutSec: at.fadeOutSec ?? 0 };
}

/** The song's uploaded tracks (track-scoped user-audio artifacts), in song order. */
export function userAudioTracks(song: Pick<Song, 'aiArtifacts'>): (AIArtifact & { attachedTo: UserAudioAttachment })[] {
  return song.aiArtifacts.filter((a): a is AIArtifact & { attachedTo: UserAudioAttachment } => a.kind === USER_AUDIO_KIND && a.attachedTo.scope === 'track');
}

/** Whether an uploaded track still plays: the song's tempo is the one it was added at. */
export function isUserAudioFresh(song: Pick<Song, 'bpm'>, a: AIArtifact): boolean {
  if (a.kind !== USER_AUDIO_KIND || a.attachedTo.scope !== 'track') throw new Error(`isUserAudioFresh: artifact "${a.id}" is not an uploaded track`);
  return a.attachedTo.bpm === song.bpm;
}

/** The sections whose singing is replaced by vocal chops (an uploaded track with chopsOf, not chopsWithSinging, that
 *  plays: unmuted, at the song's tempo): their sung takes are silent. */
export function choppedSections(song: Pick<Song, 'aiArtifacts' | 'bpm'>): Set<string> {
  const out = new Set<string>();
  for (const a of userAudioTracks(song)) {
    if (a.attachedTo.chopsOf !== undefined && a.attachedTo.chopsWithSinging !== true && a.muted !== true && isUserAudioFresh(song, a)) out.add(a.attachedTo.chopsOf);
  }
  return out;
}

/** A section's vocal chops track (chopsOf), if it has one: whether they replace its singing or play under it. */
export function sectionChopsOf(song: Pick<Song, 'aiArtifacts'>, section: string): { track: string; withSinging: boolean; options: ChopOptions | undefined; chops: readonly ChopOnClip[] | undefined } | undefined {
  const a = userAudioTracks(song).find((x) => x.attachedTo.chopsOf === section);
  return a === undefined ? undefined : { track: a.attachedTo.instrument, withSinging: a.attachedTo.chopsWithSinging === true, options: a.attachedTo.chopsOptions, chops: a.attachedTo.chopList };
}

/** The track a section's vocal chops play on (Turn into vocal chops). */
export function sectionChopsTrack(section: string): string {
  return `Chops ${section}`;
}

/** Endings the engine strips to group a drum kit's lanes (Mixer.h baseName), and the mixer's wet-lane ending. */
const MERGING_ENDINGS = ['-kicks', '-snares', '-toms', '-rest', ' wet'] as const;

/** Why a name cannot be an uploaded track's, or undefined: names the engine or the mixer would fold into another
 *  track (a "(" cuts the engine's lane name there; "-kicks", "-snares", "-toms", "-rest" join a drum kit; " wet" joins
 *  a vocal's strip, as does " wet+<section type>"). */
export function userAudioNameProblem(name: string): string | undefined {
  if (name.trim() === '' || name !== name.trim()) return 'A track name cannot be empty or start or end with a space.';
  if (/[()]/u.test(name)) return `"${name}" cannot be used: track names cannot hold brackets.`;
  const ending = MERGING_ENDINGS.find((e) => name.endsWith(e));
  if (ending) return `"${name}" cannot be used: track names cannot end in "${ending.trim()}".`;
  // A vocal track's lifted wet lane ("Vocal wet+chorus", vocal-lanes.ts) joins its track's strip too.
  const track = trackOfLane(name);
  if (track !== name) return `"${name}" cannot be used: track names cannot end in "${name.slice(track.length).trim()}".`;
  return undefined;
}

/** The generator name of an empty song (no generated tracks; arrangement edits/empty-song.ts). */
export const EMPTY_SONG_GENERATOR = '@casperaki/arrangement.empty';

/** Whether a song was made empty (not generated): nothing can be regenerated from it. */
export function isEmptySong(song: Pick<Song, 'generator'>): boolean {
  return song.generator?.name === EMPTY_SONG_GENERATOR;
}
