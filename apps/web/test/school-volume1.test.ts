import { describe, expect, it } from 'vitest'
import { checkVolume } from '../src/schools/piano/checks'
import { VOLUME_1 } from '../src/schools/piano/volume1'
import { PIANO_SCHOOL } from '../src/schools/piano/volumes'

const ex = (n: number) => {
  const e = VOLUME_1.exercises[n - 1]
  if (!e || e.number !== n) throw new Error(`exercise ${n} is missing`)
  return e
}

describe('piano school volume 1', () => {
  it('passes every check', () => {
    expect(checkVolume(VOLUME_1)).toEqual([])
  })

  it('has 20 exercises numbered 1 to 20', () => {
    expect(VOLUME_1.exercises.map((e) => e.number)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
  })

  it('gives every exercise a title, a teaches line, words, 4 to 8 bars and a slow tempo', () => {
    for (const e of VOLUME_1.exercises) {
      expect(e.title.length, `exercise ${e.number} title`).toBeGreaterThan(0)
      expect(e.teaches.length, `exercise ${e.number} teaches`).toBeGreaterThan(0)
      expect(e.bars, `exercise ${e.number} bars`).toBeGreaterThanOrEqual(4)
      expect(e.bars, `exercise ${e.number} bars`).toBeLessThanOrEqual(8)
      expect(e.bpm, `exercise ${e.number} bpm`).toBeGreaterThanOrEqual(60)
      expect(e.bpm, `exercise ${e.number} bpm`).toBeLessThanOrEqual(80)
      expect(e.notes.every((n) => n.syllable !== undefined && n.syllable.length > 0), `exercise ${e.number} words`).toBe(true)
    }
  })

  it('starts with the right thumb alone on middle C in quarter notes', () => {
    const e = ex(1)
    expect(e.meter).toBe(4)
    expect(e.notes.every((n) => n.hand === 'right' && n.pitch === 60 && n.finger === 1 && n.length === 1)).toBe(true)
  })

  it('gives exercise 2 to the left thumb on middle C in quarter notes', () => {
    const e = ex(2)
    expect(e.meter).toBe(4)
    expect(e.notes.every((n) => n.hand === 'left' && n.pitch === 60 && n.finger === 1 && n.length === 1)).toBe(true)
  })

  it('brings the dotted half note first in exercise 15, still in 4/4', () => {
    const first = VOLUME_1.exercises.find((e) => e.notes.some((n) => n.length === 3))
    expect(first?.number).toBe(15)
    expect(first?.meter).toBe(4)
  })

  it('brings 3/4 time and the dotted half note in exercise 16', () => {
    const e = ex(16)
    expect(e.meter).toBe(3)
    expect(e.notes.some((n) => n.length === 3)).toBe(true)
  })

  it('ends with three songs where the hands take turns', () => {
    for (const n of [18, 19, 20]) {
      const hands = new Set(ex(n).notes.map((x) => x.hand))
      expect(hands, `exercise ${n}`).toEqual(new Set(['right', 'left']))
      expect(ex(n).newThing).toBe('review')
    }
  })

  it('opens every exercise from 17 on with a dynamic', () => {
    for (const e of VOLUME_1.exercises.slice(16)) {
      const first = [...e.notes].sort((a, b) => a.start - b.start)[0]
      expect(first.dynamic, `exercise ${e.number}`).toBeDefined()
    }
  })

  it('does not end the volume on three waltzes', () => {
    expect([18, 19, 20].map((n) => ex(n).meter)).toContain(4)
  })

  it('credits the well-known songs it uses', () => {
    const credited = VOLUME_1.exercises.filter((e) => e.source !== undefined)
    expect(credited.length).toBeGreaterThan(0)
    for (const e of credited) expect(e.source?.length, `exercise ${e.number} source`).toBeGreaterThan(0)
  })

  it('ends every exercise on middle C', () => {
    for (const e of VOLUME_1.exercises) {
      const last = [...e.notes].sort((a, b) => a.start - b.start).at(-1)
      expect(last?.pitch, `exercise ${e.number}`).toBe(60)
    }
  })

  it('lists 8 volumes, ending with the minuet', () => {
    expect(PIANO_SCHOOL.map((v) => v.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(PIANO_SCHOOL[0]).toBe(VOLUME_1)
    for (const v of PIANO_SCHOOL.slice(1)) {
      expect(v.title.length).toBeGreaterThan(0)
      expect(v.topic.length).toBeGreaterThan(0)
      expect(v.exercises).toEqual([])
    }
    expect(PIANO_SCHOOL[7].topic).toMatch(/minuet/i)
  })
})
