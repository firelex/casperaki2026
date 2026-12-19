// A loop (percussion loop, fill, build-up, tonal loop) recorded in another metre than the open song's cannot go into it:
// the sound lists grey it with the words the brain refuses it with (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md, Loops).
import { loopMetreRefusal, type TimeSignature } from '@casperaki/song-schema/time-signature';

import type { SoundItem } from '../../api/sounds';

/** Why a sound cannot go into the open song: a loop recorded in another metre (the brain refuses it with the same words).
 *  Nothing outside a song (songMetre null) and nothing for sounds that are no loop. */
export function metreRefusalOf(s: Pick<SoundItem, 'timeSignature'>, songMetre: TimeSignature | null): string | undefined {
  if (songMetre === null || s.timeSignature === null || s.timeSignature === songMetre) return undefined;
  return loopMetreRefusal(s.timeSignature, songMetre);
}
