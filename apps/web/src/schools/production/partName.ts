/** The names the pupil sees for the engine's lane names; every other lane is shown as it is, first letter capital. */
const READABLE: Readonly<Record<string, string>> = { PopStrings: 'Strings', PluckedSynths: 'Plucked synths' };

/** One readable name for a lane, used on the page and in the words the tutor gets, so both say the same. */
export function partName(lane: string): string {
  return READABLE[lane] ?? `${lane.charAt(0).toUpperCase()}${lane.slice(1)}`;
}
