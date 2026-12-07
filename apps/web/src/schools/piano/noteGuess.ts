// Guess the notes (owner 2026-12-07): a note is shown on the staff, the child plays its key. The range of notes asked
// is set with the lowest and highest key; white keys only, or black ones too.

export interface GuessRange {
  readonly low: number
  readonly high: number
  readonly whiteOnly: boolean
}

/** Round middle C, white keys: C4 to G4, the right hand's first position. */
export const DEFAULT_RANGE: GuessRange = { low: 60, high: 67, whiteOnly: true }
/** The keys the range sliders reach: C2 to C6. */
export const SLIDER_LOW = 36
export const SLIDER_HIGH = 84

const BLACK = new Set([1, 3, 6, 8, 10])
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']

export const isBlack = (pitch: number): boolean => BLACK.has(((pitch % 12) + 12) % 12)

/** "C4" for middle C, "C♯4" above it. */
export function keyName(pitch: number): string {
  return `${NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 1}`
}

export function rangeKeys(r: GuessRange): number[] {
  if (r.low > r.high) throw new Error(`rangeKeys: the lowest key (${keyName(r.low)}) is above the highest (${keyName(r.high)})`)
  const out: number[] = []
  for (let p = r.low; p <= r.high; p++) if (!r.whiteOnly || !isBlack(p)) out.push(p)
  return out
}

/** A key of the range at random, not the one just asked (unless it is the only one). */
export function pickNote(r: GuessRange, previous: number | undefined, rng: () => number): number {
  const keys = rangeKeys(r)
  if (keys.length === 0) throw new Error(`pickNote: no keys from ${keyName(r.low)} to ${keyName(r.high)}${r.whiteOnly ? ' (white keys only)' : ''}`)
  const choices = keys.length > 1 ? keys.filter((k) => k !== previous) : keys
  return choices[Math.min(choices.length - 1, Math.floor(rng() * choices.length))]!
}

export function judge(target: number, played: number): 'right' | 'higher' | 'lower' {
  return played === target ? 'right' : played > target ? 'higher' : 'lower'
}
