// The transitions a song can take. The percussion fill and build-up play tempo-matched 4/4 recordings (loops), which a
// 3/4 or 6/8 song cannot take (the brain refuses them: "This loop is in 4/4; this song is in 3/4."), so the transitions
// window does not offer them there (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md, Loops).
import type { TimeSignature } from '@casperaki/song-schema/time-signature';

/** The transition types that play 4/4 loop audio. */
export const FOUR_FOUR_LOOP_TRANSITIONS: ReadonlySet<string> = new Set(['percussionBreaksFills', 'percussionBreaksBuildups']);

/** The types the window offers to add in a song of this metre. */
export function transitionTypesForMetre<T extends { readonly type: string }>(types: readonly T[], songMetre: TimeSignature): T[] {
  return songMetre === '4/4' ? [...types] : types.filter((t) => !FOUR_FOUR_LOOP_TRANSITIONS.has(t.type));
}
