// Uploaded and recorded tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the user's own
// audio, stored once as <sha256>.ogg in the takes directory and played as one clip from `startSec` (seconds from the
// song's start; may be negative, the part before the song is not heard) through the group bus the user chose. A vocal
// keeps its transcribed notes on the artifact. The clip is fresh while the song's tempo is the one it was added at
// (no time-stretching yet). No node imports: browsers import this file.

import type { AIArtifact } from './schemas/ai-artifact.js';
import type { Song } from './schemas/song.js';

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
