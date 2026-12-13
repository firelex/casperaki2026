import type { Song } from './schemas/song.js';
import { stableStringify } from './canonical/stringify.js';
import { ADLIBS_TRACK } from './adlibs.js';
import { LEAD_LANE } from './sung-lines.js';

// No node:crypto here, so browsers can import this file ("@casperaki/song-schema/vocal-take-input") and hash the
// canonical text with their own SHA-256 (vocalTakeFingerprint hashes the same text).
export const SUNG_TAKE_KINDS = ['yue2-vocal', 'soulx-vocal'] as const;

/** The loudness (LUFS) the brain stores every lead take at (the reasons are in apps/brain/src/sing/singTask.ts). */
export const LEAD_TAKE_LUFS = -16.8;
/** Backing vocals under their section's lead (dB, loudness of the singing parts): the owner's demo. */
export const BACKING_DB = -9;

/** The text a sung take's fingerprint is the SHA-256 of: tempo, the section's bars, and the track's lane in it (for
 *  the Ad-libs, the lead's lane too). */
export function vocalTakeCanonical(song: Song, segment: string, track: string): string {
  const section = song.songStructure.find((s) => s.name === segment);
  if (!section) throw new Error(`vocalTakeFingerprint: song has no segment "${segment}" in songStructure`);
  const payload = song.arrangement[segment];
  if (!payload) throw new Error(`vocalTakeFingerprint: song has no arrangement for segment "${segment}"`);
  return stableStringify({
    bpm: song.bpm,
    bars: section.bars,
    lane: payload.overrides[track] ?? null,
    // ad-libs are written against the lead: a change to it makes them out of date (they may clash with it now)
    ...(track === ADLIBS_TRACK ? { lead: payload.overrides[LEAD_LANE] ?? null } : {}),
  });
}
