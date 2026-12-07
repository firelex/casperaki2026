// Where the portrait camera stands: framed on the singer's head, so every body is pictured the same way (the male
// pack's head is 7.8 cm higher than the female's; a fixed camera height cut the top of his head off).

/** How far the portrait camera stands from the avatar, in metres. */
export const PORTRAIT_DISTANCE = 0.75;
/** The camera's height relative to the head bone: the female pack's head bone is at 1.344 m and its portraits were
 *  taken from 1.32 m, the framing the owner's singers have. */
const BELOW_HEAD = 0.024;

/** The camera framing for a portrait of an avatar whose head bone is at `headY` metres. */
export function portraitFraming(headY: number): { distance: number; height: number } {
  if (!Number.isFinite(headY)) throw new Error(`The portrait: the avatar's head is at ${headY} m, not a height.`);
  return { distance: PORTRAIT_DISTANCE, height: Math.round((headY - BELOW_HEAD) * 1e6) / 1e6 };
}
