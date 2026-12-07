// The tutor's lines (docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md, "The line bank"): written by hand,
// many per situation, so a child hears variety. Slots: {note} (a note name), {finger} (1-5), {hand} (right or left).

import bank from './lines.json'

export const SITUATIONS = [
  'start',
  'goodStart',
  'lineDone',
  'pieceDone',
  'pieceDoneWithHelp',
  'wrongHigher',
  'wrongLower',
  'wrongHand',
  'blackInsteadOfWhite',
  'show',
  'playIt',
  'restart',
  'pause',
  'again',
  'checkupTick',
  'recitalCheer',
] as const
export type Situation = (typeof SITUATIONS)[number]
export type LineBank = Readonly<Record<Situation, readonly string[]>>

export const BANK: LineBank = bank

/** The fewest lines a situation may have: more for the ones heard most. */
export const MIN_LINES: Readonly<Record<Situation, number>> = Object.fromEntries(
  SITUATIONS.map((s) => [s, s === 'lineDone' || s === 'wrongHigher' || s === 'wrongLower' ? 40 : 20]),
) as Record<Situation, number>

const NAMES = ['C', 'C sharp', 'D', 'D sharp', 'E', 'F', 'F sharp', 'G', 'G sharp', 'A', 'A sharp', 'B'] as const

/** A key's name as the tutor says it ("C sharp"). */
export function noteName(pitch: number): string {
  if (!Number.isInteger(pitch)) throw new Error(`noteName: pitch ${pitch} is not a key`)
  return NAMES[((pitch % 12) + 12) % 12]!
}

/** The line with its slots filled; a slot without a value is an error. */
export function fill(line: string, slots: Readonly<Record<string, string>>): string {
  return line.replace(/\{(\w+)\}/gu, (_, name: string) => {
    const v = slots[name]
    if (v === undefined) throw new Error(`fill: the line "${line}" needs {${name}}, which was not given`)
    return v
  })
}

/** Picks lines at random, never one of the same situation's last `recent` (or all but one, when it has fewer). */
export class LinePicker {
  private readonly recent = new Map<Situation, string[]>()

  constructor(
    private readonly bank: LineBank,
    private readonly rng: () => number,
    private readonly window = 20,
  ) {}

  pick(s: Situation, slots: Readonly<Record<string, string>> = {}): string {
    const lines = this.bank[s]
    if (lines.length === 0) throw new Error(`LinePicker: no lines for "${s}"`)
    const last = this.recent.get(s) ?? []
    const keep = Math.min(this.window, lines.length - 1)
    const fresh = lines.filter((l) => !last.slice(last.length - keep).includes(l))
    const line = fresh[Math.floor(this.rng() * fresh.length)]!
    this.recent.set(s, [...last, line].slice(-this.window))
    return fill(line, slots)
  }
}
