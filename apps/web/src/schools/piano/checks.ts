import type { Allowed, Exercise, Hand, SchoolNote, Volume } from './exercise'

const EPS = 1e-6

// The fixed five-finger position: pitch -> finger, per hand.
const FINGER: Record<Hand, Readonly<Record<number, number>>> = {
  right: { 60: 1, 62: 2, 64: 3, 65: 4, 67: 5 },
  left: { 60: 1, 59: 2, 57: 3, 55: 4, 53: 5 },
}

const BLACK_KEYS = new Set([1, 3, 6, 8, 10])

function sameSet(a: readonly number[], b: readonly number[]): boolean {
  const sa = new Set(a)
  const sb = new Set(b)
  return sa.size === sb.size && [...sa].every((x) => sb.has(x))
}

function lengthIn(list: readonly number[], x: number): boolean {
  return list.some((l) => Math.abs(l - x) < EPS)
}

/** The fields of `allowed` that changed, using the names the lesson uses. */
function changedFields(prev: Allowed, cur: Allowed): string[] {
  const out: string[] = []
  if (!sameSet(prev.right, cur.right) || !sameSet(prev.left, cur.left)) out.push('notes')
  if (prev.lengths.length !== cur.lengths.length || !prev.lengths.every((l) => lengthIn(cur.lengths, l))) out.push('lengths')
  if (prev.rests !== cur.rests) out.push('rests')
  if (prev.meter !== cur.meter) out.push('meter')
  if (prev.dynamics !== cur.dynamics) out.push('dynamics')
  if (prev.leaps !== cur.leaps) out.push('leaps')
  return out
}

export function checkExercise(e: Exercise, previous: Exercise | undefined): string[] {
  const problems: string[] = []
  const at = `exercise ${e.number}`
  const meter = e.meter

  if (e.allowed.meter !== meter) problems.push(`${at}: meter ${meter} but allowed meter is ${e.allowed.meter}`)

  const bar = (n: SchoolNote) => Math.floor(n.start / meter + EPS) + 1
  const where = (n: SchoolNote, i: number) => `${at}, bar ${bar(n)}, note ${i + 1} (${n.hand} hand, pitch ${n.pitch})`

  e.notes.forEach((n, i) => {
    const w = where(n, i)
    const a = e.allowed[n.hand]
    if (BLACK_KEYS.has(((n.pitch % 12) + 12) % 12)) problems.push(`${w}: black key`)
    if (!a.includes(n.pitch)) problems.push(`${w}: pitch not allowed for the ${n.hand} hand`)
    if (!lengthIn(e.allowed.lengths, n.length)) problems.push(`${w}: length ${n.length} not allowed`)
    const expected = FINGER[n.hand][n.pitch]
    if (expected !== undefined && expected !== n.finger) {
      problems.push(`${w}: finger ${n.finger} but the position needs finger ${expected}`)
    }
    if (n.dynamic !== undefined && !e.allowed.dynamics) problems.push(`${w}: dynamic ${n.dynamic} not allowed`)
    if (n.start < -EPS || n.start + n.length > e.bars * meter + EPS) {
      problems.push(`${w}: outside the ${e.bars} bars`)
    } else if (Math.floor(n.start / meter + EPS) !== Math.floor((n.start + n.length) / meter - EPS)) {
      problems.push(`${w}: crosses the bar line`)
    }
  })

  // Both hands sounding at once.
  const order = e.notes.map((n, i) => i).sort((x, y) => e.notes[x].start - e.notes[y].start)
  for (let a = 0; a < order.length; a++) {
    for (let b = a + 1; b < order.length; b++) {
      const n = e.notes[order[a]]
      const m = e.notes[order[b]]
      if (m.start >= n.start + n.length - EPS) break
      if (n.hand !== m.hand) {
        problems.push(`${where(m, order[b])}: sounds together with note ${order[a] + 1} of the other hand`)
      }
    }
  }

  // Leaps: within one hand, consecutive notes may move at most one finger.
  for (const hand of ['right', 'left'] as const) {
    const idx = order.filter((i) => e.notes[i].hand === hand)
    for (let k = 1; k < idx.length; k++) {
      const p = e.notes[idx[k - 1]]
      const c = e.notes[idx[k]]
      const fp = FINGER[hand][p.pitch]
      const fc = FINGER[hand][c.pitch]
      if (fp === undefined || fc === undefined) continue // already reported as a pitch problem
      if (!e.allowed.leaps && Math.abs(fp - fc) > 1) {
        problems.push(`${where(c, idx[k])}: leap from pitch ${p.pitch}, only steps are allowed`)
      }
    }
  }

  // Full bars. With rests allowed, a gap is a rest, so every bar is full by definition.
  if (!e.allowed.rests) {
    for (let b = 1; b <= e.bars; b++) {
      const inBar = e.notes.filter((n) => bar(n) === b)
      const beats = inBar.reduce((s, n) => s + n.length, 0)
      if (Math.abs(beats - meter) > EPS) problems.push(`${at}, bar ${b}: ${beats} of ${meter} beats`)
    }
  }

  // Syllables: all or nothing, one per note.
  const syl = e.notes.filter((n) => n.syllable !== undefined).length
  if (syl > 0 && syl !== e.notes.length) {
    problems.push(`${at}: ${syl} syllables for ${e.notes.length} notes`)
  }

  // Lesson step: only one new thing at a time.
  if (previous !== undefined) {
    const changed = changedFields(previous.allowed, e.allowed)
    if (changed.length > 1) {
      problems.push(`${at}: ${changed.length} new things at once (${changed.join(', ')}); newThing names only "${e.newThing}"`)
    }
  }

  return problems
}

export function checkVolume(v: Volume): string[] {
  const problems: string[] = []
  v.exercises.forEach((e, i) => {
    if (e.number !== i + 1) problems.push(`exercise ${e.number}: expected number ${i + 1} at position ${i + 1}`)
    problems.push(...checkExercise(e, i > 0 ? v.exercises[i - 1] : undefined))
  })
  return problems
}
