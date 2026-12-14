// A song's seed as the New song dialog sends it to POST /api/songs/generate (the brain's generate body takes a string or
// an integer): the web's dialog and the assistant's new_song both convert it here, so a typed seed and an asked one
// give the same song.

/** An all-digit seed (with an optional minus sign) as a number, any other seed as its text. */
export function seedValue(text: string): string | number {
  return /^-?\d+$/u.test(text) ? Number(text) : text;
}
