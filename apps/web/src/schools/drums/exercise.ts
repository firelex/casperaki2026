import type { SchoolExercise } from '../school'

/** The school's drums and their notes in the engine's kit. */
export const DRUM_PITCH = { crash: 49, ride: 51, hat: 42, highTom: 50, middleTom: 47, snare: 38, lowTom: 43, kick: 36 } as const
export type Drum = keyof typeof DRUM_PITCH

/** Who plays a hit: the right hand, the left hand, the right foot. */
export type Limb = 'R' | 'L' | 'F'

export interface DrumSchoolHit {
  drum: Drum
  limb: Limb
  /** Beats from the beginning of the exercise. */
  start: number
}

export interface DrumExercise extends SchoolExercise {
  readonly meter: 4
  readonly hits: readonly DrumSchoolHit[]
  /** A rhyme to say while playing, a syllable a stroke ("Pit-" carries on into the next). Without one the score shows
   *  the count ("1 & 2 &"). */
  readonly words?: readonly string[]
}

/** The eighth notes of a 4/4 bar. */
const STEPS = 8

/** A bar: for each drum its eight eighth notes, the limb that plays it or "." (spaces are only for reading). */
export type BarText = Partial<Record<Drum, string>>

/** Bars written as text, one after the other, as hits in time order. */
export function hitsOf(bars: readonly BarText[]): DrumSchoolHit[] {
  const out: DrumSchoolHit[] = []
  bars.forEach((bar, b) => {
    for (const [drum, text] of Object.entries(bar) as [Drum, string][]) {
      const steps = text.replace(/ /gu, '')
      if (!/^[RLF.]{8}$/u.test(steps)) throw new Error(`hitsOf: bar ${b + 1}, ${drum}: "${text}" is not eight of R, L, F and "."`)
      ;[...steps].forEach((limb, i) => {
        if (limb !== '.') out.push({ drum, limb: limb as Limb, start: b * 4 + (i * 4) / STEPS })
      })
    }
  })
  return out.sort((x, y) => x.start - y.start)
}

/** The strokes: the times at which something is hit. */
export const strokeTimes = (hits: readonly DrumSchoolHit[]): number[] => [...new Set(hits.map((h) => h.start))].sort((a, b) => a - b)
