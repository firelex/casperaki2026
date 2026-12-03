// The engine lanes of a vocal track with sung takes (packages/engine-adapter/src/audio-clips.ts). The user sees one
// track; the engine plays it on several lanes, each with its own effect sends:
//   "<track>"               its YuE2 takes (dry sends);
//   "<track> wet"           its SoulX takes (reverb and delay);
//   "<track> wet+<type>"    its SoulX takes in sections of a type whose genre lifts the vocal sends (the wetter chorus,
//                           docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md): "Vocal wet+chorus".
// No lane name has brackets: the engine's lane grouping (Mixer.h baseName) cuts a name at "(", which would fold the
// lifted lane into the wet lane and give it the wet lane's sends.

import { vocalSendLiftDb, type VocalSendLift } from './genres.js';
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
  /** The generator block: its params may carry the song's own lifts (VOCAL_SEND_LIFTS_PARAM). */
  readonly generator?: { readonly params?: unknown } | undefined;
}

/** The generator param giving one song its own lift of the sung vocals' sends per section type, over its genre's
 *  (owner 2026-12-03 on "Hold Me Now 2": "we could try to add more reverb to the vocals on the chorus"): section type
 *  -> { reverb, delay } in dB. */
export const VOCAL_SEND_LIFTS_PARAM = 'vocalSendLifts';

function songLift(song: SongForVocalLanes, type: SongSectionType): VocalSendLift | undefined {
  const inner = (song.generator?.params as { params?: Record<string, unknown> } | undefined)?.params;
  const raw = inner?.[VOCAL_SEND_LIFTS_PARAM];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`params.${VOCAL_SEND_LIFTS_PARAM}: section type -> { reverb, delay } expected`);
  for (const [t, v] of Object.entries(raw)) {
    const lift = v as { reverb?: unknown; delay?: unknown };
    if (!isSongSectionType(t) || typeof lift !== 'object' || lift === null || typeof lift.reverb !== 'number' || typeof lift.delay !== 'number') {
      throw new Error(`params.${VOCAL_SEND_LIFTS_PARAM}.${t}: a section type -> { reverb, delay } (dB) expected`);
    }
  }
  return (raw as Record<string, VocalSendLift>)[type];
}

const NO_LIFT: VocalSendLift = { reverb: 0, delay: 0 };

/** The lane a track's SoulX take of section `segment` plays on, and its sends' lift (dB) over the wet lane's: the
 *  lifted lane of the section's type when the song's genre lifts it, else the wet lane (lift 0).
 *  Rules (the wetter chorus): a song with no genre gets no lift; a section whose type cannot be told (renamed to
 *  "Hook", an empty song's "part1": sectionTypeOfSegment) gets no lift. An unknown genre throws. */
export function wetLaneOfSection(song: SongForVocalLanes, track: string, segment: string): { lane: string; liftDb: VocalSendLift } {
  const type = sectionTypeOfSegment(song, segment);
  if (song.genre === undefined || type === undefined) return { lane: wetLane(track), liftDb: NO_LIFT };
  const liftDb = songLift(song, type) ?? vocalSendLiftDb(song.genre, type);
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
