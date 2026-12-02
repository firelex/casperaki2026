// Casperaki Techno's instrument picker (docs/74): which tracks and loops play in each section.
//
// Techno is built in long phrases from a few parts that come and go: the kick and the drum loop carry the DJ intro and
// outro; the groove adds the bass, the texture loop (a drone or atmosphere in the song's key) and the sequence
// (techno-lines.ts, thinned here); the build adds the stab; the drop has everything; the breakdown drops the kick and
// the bass, leaving the texture loop, the pad and the sequence in long notes. One draw per section type, so repeated
// sections play the same parts.

import type { Rng } from '@casperaki/music-theory';

import type { SegmentActivity } from './types.js';
import { segmentType } from '../arrangement-polish/segment-type.js';

export interface TechnoLanes {
  readonly drums: string;
  readonly bass: string;
  readonly pad: string;
  /** The stab (the recipe's always-playing pluck). */
  readonly pluck: string;
  /** The sequence (techno-lines.ts). */
  readonly sequence: string;
}

interface Parts {
  readonly lanes: string[];
  readonly loop: boolean;
  readonly tonalLoop: boolean;
}

const chance = (rng: Rng, p: number) => rng.next() < p;

function partsFor(rng: Rng, type: string, l: TechnoLanes): Parts {
  switch (type) {
    case 'intro':
      // The DJ intro: the beat and the drum loop; the bass joins in some songs.
      return { lanes: chance(rng, 0.4) ? [l.drums, l.bass] : [l.drums], loop: true, tonalLoop: false };
    case 'verse':
      // The groove: beat, bass, drum loop and the tonal loop; a stab in some songs.
      return { lanes: chance(rng, 0.35) ? [l.drums, l.bass, l.sequence, l.pluck] : [l.drums, l.bass, l.sequence], loop: true, tonalLoop: true };
    case 'preChorus':
      // The build: the stab comes in over the groove, the drum loop drops out for the build's own hats.
      return { lanes: [l.drums, l.bass, l.pluck, l.sequence], loop: false, tonalLoop: true };
    case 'chorus':
      // Not in the techno forms; a sung chorus if one appears: the tonal loop and the pad.
      return { lanes: [l.pad], loop: false, tonalLoop: true };
    case 'bridge':
      // The drop: everything, the pad in half the songs.
      return { lanes: chance(rng, 0.5) ? [l.drums, l.bass, l.pluck, l.sequence, l.pad] : [l.drums, l.bass, l.pluck, l.sequence], loop: true, tonalLoop: true };
    case 'break':
      // The breakdown: no kick, no bass: the tonal loop over the pad, the stab in some songs.
      return { lanes: chance(rng, 0.4) ? [l.pad, l.sequence, l.pluck] : [l.pad, l.sequence], loop: false, tonalLoop: true };
    case 'outro':
      // The DJ outro: beat and drum loop, the bass in some songs.
      return { lanes: chance(rng, 0.5) ? [l.drums, l.bass] : [l.drums], loop: true, tonalLoop: false };
    default:
      throw new Error(`techno parts: no rule for the section type "${type}"`);
  }
}

/** Every section's tracks and loops under the techno rules. `hasLoop` / `hasTonalLoop`: whether the song has them. */
export function technoParts(
  rng: Rng,
  segments: readonly SegmentActivity[],
  lanes: TechnoLanes,
  hasLoop: boolean,
  hasTonalLoop: boolean,
): SegmentActivity[] {
  const byType = new Map<string, Parts>();
  return segments.map((seg) => {
    const type = segmentType(seg.segmentName);
    let parts = byType.get(type);
    if (!parts) {
      parts = partsFor(rng.fork(type), type, lanes);
      byType.set(type, parts);
    }
    return {
      ...seg,
      activeLanes: [...parts.lanes],
      loopActive: hasLoop && parts.loop,
      tonalLoopActive: hasTonalLoop && parts.tonalLoop,
    };
  });
}
