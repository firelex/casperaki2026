// The drum school's rules, checked over every exercise (test/drum-school.test.ts).

import type { SchoolVolume } from '../school'
import { strokeTimes, type DrumExercise } from './exercise'

const TOMS: ReadonlySet<string> = new Set(['highTom', 'middleTom', 'lowTom'])

/** What an exercise asks of the player. The toms are one thing: they are met together, going round the kit. */
export function skillsOf(e: DrumExercise): Set<string> {
  const out = new Set<string>()
  for (const h of e.hits) {
    out.add(TOMS.has(h.drum) ? 'the toms' : `the ${h.drum}`)
    if (h.limb !== 'F') out.add(`the ${h.limb === 'R' ? 'right' : 'left'} hand`)
    if (!Number.isInteger(h.start)) out.add('eighth notes')
  }
  const times = new Set(strokeTimes(e.hits))
  for (let beat = 0; beat < e.bars * 4; beat++) if (!times.has(beat)) out.add('rests')
  if (e.hits.length > times.size) out.add('two limbs at once')
  return out
}

/** What is wrong with a volume, a line each. */
export function checkDrumVolume(v: SchoolVolume<DrumExercise>): string[] {
  const problems: string[] = []
  const known = new Set<string>()
  v.exercises.forEach((e, i) => {
    const at = `exercise ${e.number}`
    if (e.number !== i + 1) problems.push(`${at}: expected number ${i + 1}`)
    for (const t of strokeTimes(e.hits)) {
      const where = `${at}, bar ${Math.floor(t / 4) + 1}, beat ${(t % 4) + 1}`
      const hits = e.hits.filter((h) => h.start === t)
      if (t >= e.bars * 4) problems.push(`${where}: after the last bar`)
      if (new Set(hits.map((h) => h.limb)).size !== hits.length) problems.push(`${where}: one limb plays two drums`)
      for (const h of hits) if ((h.drum === 'kick') !== (h.limb === 'F')) problems.push(`${where}: ${h.limb} plays the ${h.drum}`)
    }
    for (let b = 0; b < e.bars; b++) if (!e.hits.some((h) => Math.floor(h.start / 4) === b)) problems.push(`${at}, bar ${b + 1}: no hits`)
    const strokes = strokeTimes(e.hits).length
    if (e.words && e.words.length !== strokes) problems.push(`${at}: ${e.words.length} syllables for ${strokes} strokes`)
    const fresh = [...skillsOf(e)].filter((s) => !known.has(s))
    if (i > 0 && fresh.length > 1) problems.push(`${at}: ${fresh.length} new things at once (${fresh.join(', ')})`)
    for (const s of fresh) known.add(s)
  })
  return problems
}
