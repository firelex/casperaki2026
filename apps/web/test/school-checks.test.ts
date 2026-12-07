import { describe, expect, it } from 'vitest'
import { MIDDLE_C_POSITION, type Allowed, type Exercise, type SchoolNote } from '../src/schools/piano/exercise'
import { checkExercise, checkVolume } from '../src/schools/piano/checks'

const allowed: Allowed = {
  right: [60, 62, 64],
  left: [60, 59],
  lengths: [1, 2, 4],
  rests: false,
  meters: [4],
  dynamics: false,
  leaps: false,
  blackKeys: false,
}

const r = (pitch: number, finger: SchoolNote['finger'], start: number, length: number, extra: Partial<SchoolNote> = {}): SchoolNote =>
  ({ hand: 'right', pitch, finger, start, length, ...extra })

function ex(notes: SchoolNote[], over: Partial<Exercise> = {}, al: Partial<Allowed> = {}): Exercise {
  return {
    number: 3, title: 't', teaches: 'x', meter: 4, bpm: 60, bars: 2, notes, allowed: { ...allowed, ...al }, newThing: 'start',
    kind: 'piece', position: MIDDLE_C_POSITION, parentNote: 'Show your child.', childLine: 'Off we go!', ...over,
  }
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
  it('flags a word whose syllables are split between the hands', () => {
    const l: SchoolNote = { hand: 'left', pitch: 60, finger: 1, start: 4, length: 4, syllable: 'dle' }
    const p = checkExercise(ex([r(60, 1, 0, 2, { syllable: 'Hap-' }), r(62, 2, 2, 2, { syllable: 'Mid-' }), l]), undefined)
    expect(p).toContain('exercise 3, bar 1, note 2 (right hand, pitch 62): the word goes on ("Mid-") in the other hand\'s next note')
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
    expect(checkExercise(ex(clean(), { newThing: 'rests' }, { rests: true }), prev)).toEqual([])
  })
  it('flags a syllable count that differs from the note count', () => {
    const notes = clean()
    notes[0] = { ...notes[0], syllable: 'la' }
    const p = checkExercise(ex(notes), undefined)
    expect(p).toContain('exercise 3: 1 syllable(s) for 4 notes')
  })
  it('allows gaps as rests when rests are allowed', () => {
    expect(checkExercise(ex([r(60, 1, 0, 2), r(62, 2, 6, 2)], {}, { rests: true }), undefined)).toEqual([])
  })
  it('checks a volume end to end', () => {
    const a = ex(clean(), { number: 1 })
    const b = ex(clean(), { number: 3 })
    expect(checkVolume({ number: 1, title: 'v', topic: 't', exercises: [a, b] })[0]).toContain('expected number 2')
  })

  const has = (p: string[], ...parts: string[]) => p.some((s) => parts.every((x) => s.includes(x)))

  it('flags overlapping notes in the same hand', () => {
    const p = checkExercise(ex([r(60, 1, 0, 2), r(62, 2, 1, 2), r(64, 3, 4, 4)], {}, { rests: true }), undefined)
    expect(has(p, 'exercise 3, bar 1, note 2', 'overlaps note 1 of the same hand')).toBe(true)
  })
  it('flags a pitch outside the position even when allowed lists it', () => {
    const e = ex([r(69, 5, 0, 4), r(60, 1, 4, 4)], {}, { right: [60, 69] })
    const p = checkExercise(e, undefined)
    expect(has(p, 'exercise 3, bar 1, note 1', 'pitch 69 is outside the position for the right hand')).toBe(true)
    expect(has(p, 'allowed right pitch 69')).toBe(true)
  })
  it('flags allowed left pitches outside the position', () => {
    const p = checkExercise(ex(clean(), {}, { left: [60, 62] }), undefined)
    expect(has(p, 'allowed left pitch 62', 'outside the position for the left hand')).toBe(true)
  })
  it('requires the first exercise to be "start"', () => {
    expect(has(checkExercise(ex(clean(), { newThing: 'notes' }), undefined), 'exercise 3', 'first exercise', 'start')).toBe(true)
  })
  it('newThing must name the one changed field', () => {
    const prev = ex(clean(), { number: 2 })
    expect(checkExercise(ex(clean(), { newThing: 'lengths' }, { rests: true }), prev).some((s) => s.includes('"lengths"') && s.includes('rests'))).toBe(true)
    expect(has(checkExercise(ex(clean(), { newThing: '' }, { rests: true }), prev), 'exercise 3', '""', 'rests')).toBe(true)
  })
  it('review needs no changes, and no changes needs review', () => {
    const prev = ex(clean(), { number: 2 })
    expect(checkExercise(ex(clean(), { newThing: 'review' }), prev)).toEqual([])
    expect(has(checkExercise(ex(clean(), { newThing: 'notes' }), prev), 'exercise 3', '"notes"', 'review')).toBe(true)
    expect(has(checkExercise(ex(clean(), { newThing: 'review' }, { rests: true }), prev), 'exercise 3', '"review"', 'rests')).toBe(true)
  })
  it('accepts a single meter or leaps change named correctly', () => {
    const prev = ex(clean(), { number: 2 })
    const three = ex([r(60, 1, 0, 2), r(62, 2, 2, 1), r(64, 3, 3, 2), r(62, 2, 5, 1)], { newThing: 'meter', meter: 3 }, { meters: [4, 3] })
    expect(checkExercise(three, prev)).toEqual([])
    expect(checkExercise(ex(clean(), { newThing: 'leaps' }, { leaps: true }), prev)).toEqual([])
    expect(has(checkExercise(ex(clean(), { newThing: 'leaps' }, { meters: [4, 3] }), prev), '"leaps"', 'meter')).toBe(true)
  })
  it('compares meters as a set and lets a later exercise go back to a learned meter', () => {
    const prev = ex(clean(), { number: 2 }, { meters: [4, 3] })
    expect(checkExercise(ex(clean(), { newThing: 'review' }, { meters: [3, 4] }), prev)).toEqual([])
    const three = ex([r(60, 1, 0, 2), r(62, 2, 2, 1), r(64, 3, 3, 2), r(62, 2, 5, 1)], { newThing: 'review', meter: 3 }, { meters: [4, 3] })
    expect(checkExercise(three, prev)).toEqual([])
  })
  it('with rests allowed still needs a note in every bar', () => {
    const p = checkExercise(ex([r(60, 1, 0, 2), r(62, 2, 2, 2)], { bars: 3 }, { rests: true }), undefined)
    expect(p).toContain('exercise 3, bar 2: no notes')
    expect(p).toContain('exercise 3, bar 3: no notes')
  })
  it('with rests allowed the last note must end the last bar', () => {
    const p = checkExercise(ex([r(60, 1, 0, 2), r(62, 2, 4, 2)], {}, { rests: true }), undefined)
    expect(has(p, 'exercise 3', 'ends at beat 6', 'beat 8')).toBe(true)
  })
  it('flags notes outside the bars and notes crossing a bar line', () => {
    const out = checkExercise(ex([r(60, 1, 0, 4), r(62, 2, 4, 4), r(64, 3, 8, 4)]), undefined)
    expect(has(out, 'exercise 3, bar 3, note 3', 'outside the 2 bars')).toBe(true)
    const cross = checkExercise(ex([r(60, 1, 0, 2), r(62, 2, 2, 4), r(64, 3, 6, 2)]), undefined)
    expect(has(cross, 'exercise 3, bar 1, note 2', 'crosses the bar line')).toBe(true)
  })
  it('checks a meter-3 exercise', () => {
    const good = ex([r(60, 1, 0, 2), r(62, 2, 2, 1), r(64, 3, 3, 3)], { meter: 3 }, { meters: [3], lengths: [1, 2, 3] })
    expect(checkExercise(good, undefined)).toEqual([])
    const short = ex([r(60, 1, 0, 2), r(62, 2, 3, 3)], { meter: 3 }, { meters: [3], lengths: [1, 2, 3] })
    expect(checkExercise(short, undefined)).toContain('exercise 3, bar 1: 2 of 3 beats')
    expect(has(checkExercise(ex(clean(), { meter: 3 }), undefined), 'meter 3 is not in the allowed meters (4)')).toBe(true)
  })
  it('validates number, bars and bpm', () => {
    const p = checkExercise(ex(clean(), { number: 0, bars: 1.5, bpm: 0 }), undefined)
    expect(has(p, 'number 0', 'positive integer')).toBe(true)
    expect(has(p, 'bars 1.5', 'positive integer')).toBe(true)
    expect(has(p, 'bpm 0', 'positive')).toBe(true)
  })

  it('takes fingers from the exercise position, and allows black keys only when blackKeys is on', () => {
    const position = { right: { 61: 2, 63: 3 } as const, left: {} }
    const notes = [r(61, 2, 0, 2), r(63, 3, 2, 2)]
    const off = checkExercise(ex(notes, { bars: 1, position }, { right: [61, 63], left: [] }), undefined)
    expect(has(off, 'note 1', 'black key')).toBe(true)
    expect(checkExercise(ex(notes, { bars: 1, position }, { right: [61, 63], left: [], blackKeys: true }), undefined)).toEqual([])
  })
  it('lets a learn item have no notes, but needs its paragraphs', () => {
    const learn = ex([], { kind: 'learn', paragraphs: ['Your fingers have numbers.'] })
    expect(checkExercise(learn, undefined)).toEqual([])
    expect(has(checkExercise(ex([], { kind: 'learn' }), undefined), 'exercise 3', 'learn item needs paragraphs')).toBe(true)
  })
  it('flags a piece without notes', () => {
    expect(has(checkExercise(ex([]), undefined), 'exercise 3', 'has no notes')).toBe(true)
  })
  it('needs tasks on a check-up', () => {
    expect(has(checkExercise(ex(clean(), { kind: 'checkup' }), undefined), 'exercise 3', 'check-up needs tasks')).toBe(true)
  })
  it('needs a parent note and a child line', () => {
    const p = checkExercise(ex(clean(), { parentNote: '', childLine: ' ' }), undefined)
    expect(has(p, 'exercise 3', 'parentNote')).toBe(true)
    expect(has(p, 'exercise 3', 'childLine')).toBe(true)
  })
  it('names drawings as lower-case webp files', () => {
    expect(has(checkExercise(ex(clean(), { drawing: 'Frog.png' }), undefined), 'exercise 3', 'drawing "Frog.png"')).toBe(true)
    expect(checkExercise(ex(clean(), { drawing: 'rain-frog.webp' }), undefined)).toEqual([])
  })
  it('skips items without notes when looking for one new thing', () => {
    const a = ex(clean(), { number: 1 })
    const learn = ex([], { number: 2, kind: 'learn', paragraphs: ['p'], newThing: 'review' }, { rests: true })
    const b = ex(clean(), { number: 3, newThing: 'rests' }, { rests: true })
    expect(checkVolume({ number: 1, title: 'v', topic: 't', exercises: [a, learn, b] })).toEqual([])
  })

  it('flags a position where two neighbouring fingers sit more than 2 semitones apart', () => {
    const position = { right: { 60: 1, 64: 2 } as const, left: {} }
    const p = checkExercise(ex([r(60, 1, 0, 4), r(64, 2, 4, 4)], { position }, { right: [60, 64], left: [], leaps: true }), undefined)
    expect(has(p, 'exercise 3', 'fingers 1 and 2', 'right hand', '4 semitones')).toBe(true)
  })
})
