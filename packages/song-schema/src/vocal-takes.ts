import { createHash } from 'node:crypto';
import type { Song } from './schemas/song.js';
import type { AIArtifact } from './schemas/ai-artifact.js';
import { vocalTakeCanonical } from './vocal-take-input.js';
import { lineCanonical, sectionCanonicalForLines, staleLinesWith } from './line-takes.js';
import type { SungNote } from './sung-lines.js';
import { isOldStutter, vocalFxTakeOf } from './vocal-fx.js';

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
  if (artifact.lines !== undefined) {
    return stored === sectionFingerprintForLines(song, at.segment, at.instrument);
  }
  return stored === vocalTakeFingerprint(song, at.segment, at.instrument);
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** A take with lines: its section fingerprint (conditioning.hashes[0]), the one isTakeFresh compares. */
export function sectionFingerprintForLines(song: Song, segment: string, track: string): string {
  return sha256(sectionCanonicalForLines(song, segment, track));
}

/** A recorded line's fingerprint (TakeLine.fingerprint), the one staleLines compares: its sung notes and what it is
 *  fitted against (lineCanonical). */
export function lineFingerprint(notes: readonly SungNote[], fitTo: number | null): string {
  return sha256(lineCanonical(notes, fitTo));
}

/** The lines of a take with recorded lines that are out of date, and the recorded lines still matching. */
export function staleLines(song: Song, take: AIArtifact) {
  return staleLinesWith(song, take, sha256);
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

