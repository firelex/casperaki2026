import { describe, expect, it } from 'vitest'
import type { Allowed, Exercise, SchoolNote } from '../src/schools/piano/exercise'
import { checkExercise, checkVolume } from '../src/schools/piano/checks'

const allowed: Allowed = {
  right: [60, 62, 64],
  left: [60, 59],
  lengths: [1, 2, 4],
  rests: false,
  meter: 4,
  dynamics: false,
  leaps: false,
}

const r = (pitch: number, finger: SchoolNote['finger'], start: number, length: number, extra: Partial<SchoolNote> = {}): SchoolNote =>
  ({ hand: 'right', pitch, finger, start, length, ...extra })

function ex(notes: SchoolNote[], over: Partial<Exercise> = {}, al: Partial<Allowed> = {}): Exercise {
  return { number: 3, title: 't', teaches: 'x', meter: 4, bpm: 60, bars: 2, notes, allowed: { ...allowed, ...al }, newThing: 'notes', ...over }
}

const clean = () => [r(60, 1, 0, 2), r(62, 2, 2, 2), r(64, 3, 4, 2), r(62, 2, 6, 2)]

describe('school checks', () => {
  it('passes a clean two-bar exercise', () => {
    expect(checkExercise(ex(clean()), undefined)).toEqual([])
  })
  it('flags a bar that is not full', () => {
    const p = checkExercise(ex([r(60, 1, 0, 2), r(62, 2, 2, 2), r(64, 3, 4, 2), r(62, 2, 6, 1)]), undefined)
    expect(p).toContain('exercise 3, bar 2: 3 of 4 beats')
  })
  it('flags a pitch outside allowed', () => {
    const p = checkExercise(ex([...clean().slice(0, 3), r(65, 4, 6, 2)]), undefined)
    expect(p.some((s) => s.includes('exercise 3, bar 2, note 4') && s.includes('pitch not allowed'))).toBe(true)
  })
  it('flags a length not allowed', () => {
    const p = checkExercise(ex([r(60, 1, 0, 3), r(62, 2, 3, 1), r(64, 3, 4, 4)]), undefined)
    expect(p.some((s) => s.includes('exercise 3, bar 1, note 1') && s.includes('length 3 not allowed'))).toBe(true)
  })
  it('flags a wrong finger', () => {
    const p = checkExercise(ex([r(60, 1, 0, 2), r(62, 3, 2, 2), r(64, 3, 4, 4)]), undefined)
    expect(p.some((s) => s.includes('note 2') && s.includes('finger 3 but the position needs finger 2'))).toBe(true)
  })
  it('flags a left-hand wrong finger', () => {
    const n: SchoolNote = { hand: 'left', pitch: 59, finger: 3, start: 0, length: 4 }
    const p = checkExercise(ex([n, r(60, 1, 4, 4)]), undefined)
    expect(p.some((s) => s.includes('finger 3 but the position needs finger 2'))).toBe(true)
  })
  it('flags a black key', () => {
    const p = checkExercise(ex([r(61, 1, 0, 4), r(60, 1, 4, 4)]), undefined)
    expect(p.some((s) => s.includes('exercise 3, bar 1, note 1') && s.includes('black key'))).toBe(true)
  })
  it('flags both hands sounding at once', () => {
    const l: SchoolNote = { hand: 'left', pitch: 60, finger: 1, start: 0, length: 4 }
    const p = checkExercise(ex([r(60, 1, 0, 4), l, r(62, 2, 4, 4)]), undefined)
    expect(p.some((s) => s.includes('exercise 3, bar 1') && s.includes('together'))).toBe(true)
  })
  it('flags a leap when leaps are off, not when on', () => {
    const notes = [r(60, 1, 0, 4), r(64, 3, 4, 4)]
    expect(checkExercise(ex(notes), undefined).some((s) => s.includes('bar 2, note 2') && s.includes('leap'))).toBe(true)
    expect(checkExercise(ex(notes, {}, { leaps: true }), undefined)).toEqual([])
  })
  it('flags a dynamic when dynamics are off', () => {
    const p = checkExercise(ex([r(60, 1, 0, 4, { dynamic: 'f' }), r(62, 2, 4, 4)]), undefined)
    expect(p.some((s) => s.includes('note 1') && s.includes('dynamic f not allowed'))).toBe(true)
  })
  it('flags more than one new thing against the previous exercise', () => {
    const prev = ex(clean(), { number: 2 })
    const cur = ex(clean(), {}, { rests: true, dynamics: true })
    const p = checkExercise(cur, prev)
    expect(p.some((s) => s.startsWith('exercise 3:') && s.includes('2 new things'))).toBe(true)
    expect(checkExercise(ex(clean(), {}, { rests: true }), prev)).toEqual([])
  })
  it('flags a syllable count that differs from the note count', () => {
    const notes = clean()
    notes[0] = { ...notes[0], syllable: 'la' }
    const p = checkExercise(ex(notes), undefined)
    expect(p).toContain('exercise 3: 1 syllables for 4 notes')
  })
  it('allows gaps as rests when rests are allowed', () => {
    expect(checkExercise(ex([r(60, 1, 0, 2), r(62, 2, 4, 2)], {}, { rests: true }), undefined)).toEqual([])
  })
  it('checks a volume end to end', () => {
    const a = ex(clean(), { number: 1 })
    const b = ex(clean(), { number: 3 })
    expect(checkVolume({ number: 1, title: 'v', topic: 't', exercises: [a, b] })[0]).toContain('expected number 2')
  })
})
