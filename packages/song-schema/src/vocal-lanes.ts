// The engine lanes of a vocal track with sung takes (packages/engine-adapter/src/audio-clips.ts). The user sees one
// track; the engine plays it on several lanes, each with its own effect sends:
//   "<track>"               its YuE2 takes (dry sends);
//   "<track> wet"           its SoulX takes (reverb and delay);
//   "<track> wet+<type>"    its SoulX takes in sections of a type whose genre lifts the vocal sends (the wetter chorus,
//                           docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md): "Vocal wet+chorus".
// No lane name has brackets: the engine's lane grouping (Mixer.h baseName) cuts a name at "(", which would fold the
// lifted lane into the wet lane and give it the wet lane's sends.

import { aceInstrumentOfTrack, type AceInstrument } from './ace-layer.js';
import { vocalSendLiftDb, type VocalSendLift } from './genres.js';
// user-audio.ts imports this file too: its constants are read only when isVocalLane runs
import { USER_AUDIO_KIND, type UserAudioGroup } from './user-audio.js';
import { BACKING_VOCAL_TRACKS } from './vocal-fx.js';
import type { AIArtifact } from './schemas/ai-artifact.js';
import { isSongSectionType, sectionTypeOfSegment, type SongSectionType } from './section-types.js';

/** The effect sends (dB, -100 = no send) of a vocal track's wet lane (its SoulX takes) before any lift or Pro-mode
 *  change: every sung vocal gets a light reverb and delay (owner, 2026-11-25: reverb -14 dB, delay -24 dB, no chorus).
 *  The engine adapter writes them into the lane (audio-clips.ts WET_SENDS); the web timeline shows them. */
export const WET_VOCAL_SENDS = { reverb: -14, delay: -24, chorus: -100 } as const;

/** The suffix of a vocal track's wet lane. */
export const WET_SUFFIX = ' wet';
/** What joins a wet lane to the section type of its lifted sends. */
const LIFT_MARK = '+';

export function wetLane(track: string): string {
  return `${track}${WET_SUFFIX}`;
}

/** The lane of a track's SoulX takes in sections of type `type`, whose genre lifts the vocal sends. */
export function liftedWetLane(track: string, type: SongSectionType): string {
  return `${track}${WET_SUFFIX}${LIFT_MARK}${type}`;
}

const LIFTED = new RegExp(`${WET_SUFFIX}\\${LIFT_MARK}([A-Za-z]+)$`, 'u');

/** The track a lane belongs to: "<track> wet" and "<track> wet+<section type>" are their track's; any other lane is its
 *  own. */
export function trackOfLane(lane: string): string {
  const m = LIFTED.exec(lane);
  if (m && isSongSectionType(m[1]!)) return lane.slice(0, m.index);
  return lane.endsWith(WET_SUFFIX) ? lane.slice(0, -WET_SUFFIX.length) : lane;
}

/** Whether `lane` is one of `track`'s lanes. */
export function isVocalTrackLane(lane: string, track: string): boolean {
  return trackOfLane(lane) === track;
}

/** What the lane choice reads of a song: its genre and its sections (names and stored types). */
export interface SongForVocalLanes {
  readonly genre?: string | undefined;
  readonly songStructure: readonly { readonly name: string; readonly type?: string | undefined }[];
}

const NO_LIFT: VocalSendLift = { reverb: 0, delay: 0 };

/** The lane a track's SoulX take of section `segment` plays on, and its sends' lift (dB) over the wet lane's: the
 *  lifted lane of the section's type when the song's genre lifts it, else the wet lane (lift 0).
 *  Rules (the wetter chorus): a song with no genre gets no lift; a section whose type cannot be told (renamed to
 *  "Hook", an empty song's "part1": sectionTypeOfSegment) gets no lift. An unknown genre throws. */
export function wetLaneOfSection(song: SongForVocalLanes, track: string, segment: string): { lane: string; liftDb: VocalSendLift } {
  const type = sectionTypeOfSegment(song, segment);
  if (song.genre === undefined || type === undefined) return { lane: wetLane(track), liftDb: NO_LIFT };
  const liftDb = vocalSendLiftDb(song.genre, type);
  return { lane: liftDb.reverb === 0 && liftDb.delay === 0 ? wetLane(track) : liftedWetLane(track, type), liftDb };
}

/** The engine lanes an artifact on a track may play on: the track's own lane, its wet lane and, for a SoulX take of a
 *  section, the wet lane that section's takes play on (lifted or not). None for an artifact on the whole song. */
export function lanesOfTrackArtifact(song: SongForVocalLanes, a: Pick<AIArtifact, 'kind' | 'attachedTo'>): string[] {
  const at = a.attachedTo;
  if (at.scope === 'song' || !at.instrument) return [];
  const section = a.kind === 'soulx-vocal' && at.scope === 'segment' ? [wetLaneOfSection(song, at.instrument, at.segment).lane] : [];
  return [...new Set([at.instrument, wetLane(at.instrument), ...section])];
}

/** The lead's track. */
const LEAD_TRACK = 'Vocal';
/** The AI layers that are voices (ACE_MIX_TYPES vocalsLaSinger): the rap, AI backing vocals and ad-libs. */
const VOCAL_ACE_INSTRUMENTS: readonly AceInstrument[] = ['rap', 'backing_vocals', 'adlibs'];
/** The uploaded tracks' group that is a voice (user-audio.ts USER_AUDIO_GROUPS). */
const VOCAL_USER_GROUP: UserAudioGroup = 'vocals';

/** Whether an engine lane is a vocal one, by its track (trackOfLane): the lead's Vocal, the backing vocals, the rap and
 *  the AI vocal layers (backing vocals, ad-libs), and an uploaded track in the vocals group (the song's artifacts tell
 *  which). Every other lane is the band. A dropout (Task R4) lowers every lane that is not. */
export function isVocalLane(song: { readonly aiArtifacts: readonly Pick<AIArtifact, 'kind' | 'attachedTo'>[] }, lane: string): boolean {
  const track = trackOfLane(lane);
  if (track === LEAD_TRACK || (BACKING_VOCAL_TRACKS as readonly string[]).includes(track)) return true;
  const ace = aceInstrumentOfTrack(track);
  if (ace !== undefined) return VOCAL_ACE_INSTRUMENTS.includes(ace);
  return song.aiArtifacts.some((a) => a.kind === USER_AUDIO_KIND && a.attachedTo.scope === 'track' && a.attachedTo.instrument === track && a.attachedTo.group === VOCAL_USER_GROUP);
}
