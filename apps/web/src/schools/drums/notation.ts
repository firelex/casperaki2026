// A drum-school exercise as kit notation (ABC): all stems up, every beat written out (a hit, two eighth notes, or a
// rest), the hands above the notes (R, L) and the rhyme or the count below them.

import { drumPart } from '../../editor/sequencer/drumNotation'
import { DRUM_PITCH, strokeTimes, type DrumExercise, type DrumSchoolHit } from './exercise'

/** One stroke (the hits at one time), `eighths` long. */
function strokeAbc(hits: readonly DrumSchoolHit[], eighths: 1 | 2): string {
  const hands = (['R', 'L'] as const).filter((l) => hits.some((h) => h.limb === l))
  const notes = hits.map((h) => drumPart(DRUM_PITCH[h.drum])).map((p) => `${p.x ? '!style=x!' : ''}${p.abc}`)
  return `${hands.map((l) => `"^${l}"`).join('')}${notes.length > 1 ? `[${notes.join('')}]` : notes[0]}${eighths}`
}

/** What to say at a beat: "1", "&", "2", "&". */
export const countAt = (start: number): string => (Number.isInteger(start) ? String((start % 4) + 1) : '&')

export function drumExerciseAbc(e: DrumExercise, barsPerLine: number): string {
  const at = (start: number) => e.hits.filter((h) => h.start === start)
  const beat = (b: number): string => {
    const on = at(b)
    const off = at(b + 0.5)
    if (off.length === 0) return on.length === 0 ? 'z2' : strokeAbc(on, 2)
    return `${on.length === 0 ? 'z1' : strokeAbc(on, 1)}${strokeAbc(off, 1)}`
  }
  const times = strokeTimes(e.hits)
  const lines: string[] = []
  for (let first = 0; first < e.bars; first += barsPerLine) {
    const bars = Array.from({ length: Math.min(barsPerLine, e.bars - first) }, (_, i) => [0, 1, 2, 3].map((b) => beat((first + i) * 4 + b)).join(' '))
    const end = first + barsPerLine >= e.bars
    lines.push(`${bars.join(' | ')} ${end ? '|]' : '|'}`)
    const said = times.flatMap((t, i) => (t >= first * 4 && t < (first + barsPerLine) * 4 ? [e.words ? e.words[i]! : countAt(t)] : []))
    lines.push(`w: ${said.map((s) => (s.endsWith('-') ? s : `${s} `)).join('').trim()}`)
  }
  return ['X:1', 'M:4/4', 'L:1/8', `Q:1/4=${e.bpm}`, 'K:C clef=perc', 'V:1 clef=perc stem=up', ...lines].join('\n')
}
