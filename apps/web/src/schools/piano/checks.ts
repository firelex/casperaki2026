import type { Allowed, Exercise, Hand, SchoolNote, Volume } from './exercise'

const EPS = 1e-6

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
  if (!sameSet(prev.meters, cur.meters)) out.push('meter')
  if (prev.dynamics !== cur.dynamics) out.push('dynamics')
  if (prev.leaps !== cur.leaps) out.push('leaps')
  if (prev.blackKeys !== cur.blackKeys) out.push('blackKeys')
  return out
}

export function checkExercise(e: Exercise, previous: Exercise | undefined): string[] {
  const problems: string[] = []
  const at = `exercise ${e.number}`
  const meter = e.meter
  const FINGER = e.position

  if (!Number.isInteger(e.number) || e.number < 1) problems.push(`${at}: number ${e.number} must be a positive integer`)
  if (e.parentNote.trim() === '') problems.push(`${at}: parentNote is empty`)
  if (e.childLine.trim() === '') problems.push(`${at}: childLine is empty`)
  if (e.drawing !== undefined && !/^[a-z0-9-]+\.webp$/u.test(e.drawing)) problems.push(`${at}: drawing "${e.drawing}" must be a lower-case .webp file name`)
  if (e.kind === 'learn' && (e.paragraphs === undefined || e.paragraphs.length === 0)) problems.push(`${at}: a learn item needs paragraphs`)
  if (e.kind === 'checkup' && (e.tasks === undefined || e.tasks.length === 0)) problems.push(`${at}: a check-up needs tasks`)
  if (e.kind !== 'learn' && e.notes.length === 0) problems.push(`${at}: has no notes`)
  // A Learn item's notes, if any, are only played to listen to (high and low): no position, steps or bars to check.
  if (e.kind === 'learn' || e.notes.length === 0) return problems
  if (!Number.isInteger(e.bars) || e.bars < 1) problems.push(`${at}: bars ${e.bars} must be a positive integer`)
  if (!(e.bpm > 0)) problems.push(`${at}: bpm ${e.bpm} must be positive`)
  for (const hand of ['right', 'left'] as const) {
    for (const pitch of e.allowed[hand]) {
      if (FINGER[hand][pitch] === undefined) {
        problems.push(`${at}: allowed ${hand} pitch ${pitch} is outside the position for the ${hand} hand`)
      }
    }
  }

  // Two neighbouring fingers only ever sit on keys 1 or 2 semitones apart (owner 2026-12-07).
  for (const hand of ['right', 'left'] as const) {
    const keys = Object.entries(FINGER[hand]).map(([pitch, finger]) => ({ pitch: Number(pitch), finger }))
    for (const a of keys) {
      for (const b of keys) {
        const apart = Math.abs(a.pitch - b.pitch)
        if (b.finger === a.finger + 1 && apart > 2) {
          problems.push(`${at}: fingers ${a.finger} and ${b.finger} of the ${hand} hand sit ${apart} semitones apart (keys ${a.pitch} and ${b.pitch}); neighbouring fingers take keys 1 or 2 semitones apart`)
        }
      }
    }
  }

  if (!e.allowed.meters.includes(meter)) {
    problems.push(`${at}: meter ${meter} is not in the allowed meters (${e.allowed.meters.join(', ')})`)
  }

  const bar = (n: SchoolNote) => Math.floor(n.start / meter + EPS) + 1
  const where = (n: SchoolNote, i: number) => `${at}, bar ${bar(n)}, note ${i + 1} (${n.hand} hand, pitch ${n.pitch})`

  e.notes.forEach((n, i) => {
    const w = where(n, i)
    const a = e.allowed[n.hand]
    if (!e.allowed.blackKeys && BLACK_KEYS.has(((n.pitch % 12) + 12) % 12)) problems.push(`${w}: black key`)
    if (!a.includes(n.pitch)) problems.push(`${w}: pitch not allowed for the ${n.hand} hand`)
    if (!lengthIn(e.allowed.lengths, n.length)) problems.push(`${w}: length ${n.length} not allowed`)
    const expected = FINGER[n.hand][n.pitch]
    if (expected === undefined) {
      problems.push(`${w}: pitch ${n.pitch} is outside the position for the ${n.hand} hand`)
    } else if (expected !== n.finger) {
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
      } else {
        problems.push(`${where(m, order[b])}: overlaps note ${order[a] + 1} of the same hand`)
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
      // A pitch outside the position has no finger; it is reported above as its own problem.
      if (fp !== undefined && fc !== undefined && !e.allowed.leaps && Math.abs(fp - fc) > 1) {
        problems.push(`${where(c, idx[k])}: leap from pitch ${p.pitch}, only steps are allowed`)
      }
    }
  }

  // Without rests, every bar must be filled exactly by notes. With rests, gaps are rests, but every
  // bar still needs a note and the piece must end on a note.
  if (e.allowed.rests) {
    for (let b = 1; b <= e.bars; b++) {
      if (!e.notes.some((n) => bar(n) === b)) problems.push(`${at}, bar ${b}: no notes`)
    }
    const end = Math.max(0, ...e.notes.map((n) => n.start + n.length))
    if (Math.abs(end - e.bars * meter) > EPS) {
      problems.push(`${at}: last note ends at beat ${end}, not at beat ${e.bars * meter}`)
    }
  } else {
    for (let b = 1; b <= e.bars; b++) {
      const inBar = e.notes.filter((n) => bar(n) === b)
      const beats = inBar.reduce((s, n) => s + n.length, 0)
      if (Math.abs(beats - meter) > EPS) problems.push(`${at}, bar ${b}: ${beats} of ${meter} beats`)
    }
  }

  // Syllables: all or nothing, one per note.
  const syl = e.notes.filter((n) => n.syllable !== undefined).length
  if (syl > 0 && syl !== e.notes.length) {
    problems.push(`${at}: ${syl} syllable(s) for ${e.notes.length} notes`)
  }

  // A word goes on ("Mid-") only into the same hand's next note: its words are written under that hand's staff.
  order.forEach((i, k) => {
    const n = e.notes[i]
    if (n.syllable === undefined || !n.syllable.endsWith('-')) return
    const next = order[k + 1]
    if (next === undefined) {
      problems.push(`${where(n, i)}: the word goes on ("${n.syllable}") but no note follows`)
    } else if (e.notes[next].hand !== n.hand) {
      problems.push(`${where(n, i)}: the word goes on ("${n.syllable}") in the other hand's next note`)
    }
  })

  // Lesson step: exactly one new thing, named by newThing; 'review' means none; the first is 'start'.
  if (previous === undefined) {
    if (e.newThing !== 'start') problems.push(`${at}: the first exercise must have newThing "start", not "${e.newThing}"`)
  } else {
    const changed = changedFields(previous.allowed, e.allowed)
    if (changed.length === 0) {
      if (e.newThing !== 'review') problems.push(`${at}: nothing changed, so newThing must be "review", not "${e.newThing}"`)
    } else if (changed.length === 1) {
      if (e.newThing !== changed[0]) problems.push(`${at}: newThing is "${e.newThing}" but the changed field is "${changed[0]}"`)
    } else {
      problems.push(`${at}: ${changed.length} new things at once (${changed.join(', ')}); newThing is "${e.newThing}"`)
    }
  }

  return problems
}

export function checkVolume(v: Volume): string[] {
  const problems: string[] = []
  // "One new thing" compares an item to the last item before it that was not a Learn page (Learn pages explain, they
  // do not step).
  let previous: Exercise | undefined
  v.exercises.forEach((e, i) => {
    if (e.number !== i + 1) problems.push(`exercise ${e.number}: expected number ${i + 1} at position ${i + 1}`)
    problems.push(...checkExercise(e, previous))
    if (e.kind !== 'learn') previous = e
  })
  return problems
}
