import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkVolume } from '../src/schools/piano/checks'
import { VOLUME_1 } from '../src/schools/piano/volume1'
import { PIANO_SCHOOL } from '../src/schools/piano/volumes'

const item = (n: number) => {
  const e = VOLUME_1.exercises[n - 1]
  if (!e || e.number !== n) throw new Error(`item ${n} is missing`)
  return e
}
const pitches = (n: number) => item(n).notes.map((x) => x.pitch)

describe('piano school volume 1: Finding the Keys', () => {
  it('passes every check', () => {
    expect(checkVolume(VOLUME_1)).toEqual([])
  })

  it('has 25 items numbered 1 to 25, in the planned kinds', () => {
    expect(VOLUME_1.exercises.map((e) => e.number)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1))
    const kinds = 'L L P P P L L P P P P P P L P P L P P P P P P C R'.split(' ')
    const name = { L: 'learn', P: 'piece', C: 'checkup', R: 'recital' } as const
    expect(VOLUME_1.exercises.map((e) => e.kind)).toEqual(kinds.map((k) => name[k as keyof typeof name]))
  })

  it('gives every item a parent note, a child line and a teaches line', () => {
    for (const e of VOLUME_1.exercises) {
      expect(e.parentNote.length, `item ${e.number}`).toBeGreaterThan(20)
      expect(e.childLine.length, `item ${e.number}`).toBeGreaterThan(10)
      expect(e.teaches.length, `item ${e.number}`).toBeGreaterThan(10)
    }
  })



  it('plays Beyer Op. 101 Nos. 1-4 note for note (repeats written out), credited', () => {
    expect(item(18).source).toBe('Beyer Op. 101, No. 1')
    expect(pitches(18)).toEqual([60, 62, 60, 62, 60, 62, 60, 62, 60])
    expect(item(19).source).toBe('Beyer Op. 101, No. 2')
    expect(item(19).meter).toBe(3)
    expect(pitches(19)).toEqual([60, 62, 64, 60, 62, 64, 60])
    expect(item(20).source).toBe('Beyer Op. 101, No. 3')
    expect(pitches(20)).toEqual([64, 62, 60, 64, 62, 60, 64])
    expect(item(21).source).toBe('Beyer Op. 101, No. 4')
    expect(pitches(21)).toEqual([60, 62, 64, 62, 60, 62, 64, 62, 60])
    expect(item(18).notes.map((x) => x.finger)).toEqual([1, 2, 1, 2, 1, 2, 1, 2, 1])
  })

  it('starts on the black keys before middle C', () => {
    expect(pitches(3).every((p) => p === 61 || p === 63)).toBe(true)
    expect(pitches(4).every((p) => [66, 68, 70].includes(p))).toBe(true)
    expect(item(5).notes.every((x) => x.hand === 'left')).toBe(true)
    expect(item(7).keys).toEqual([60])
  })

  it('makes every check-up task playable, and the check-up plays its tasks', () => {
    const c = item(24)
    expect(c.tasks!.length).toBeGreaterThanOrEqual(3)
    expect(c.notes).toEqual(c.tasks!.flatMap((t) => t.notes))
  })

  it('has 8 volumes; volumes 2-8 are planned, empty', () => {
    expect(PIANO_SCHOOL.map((v) => v.title)).toEqual([
      'Finding the Keys', 'The Right Hand', 'The Left Hand', 'Both Hands Together', 'Further Afield', 'Quick Notes', 'The Bass Clef', 'First Recital',
    ])
    expect(PIANO_SCHOOL.slice(1).every((v) => v.exercises.length === 0)).toBe(true)
  })

  it('gives every item its approved drawing, and every drawing file is there', () => {
    for (const e of VOLUME_1.exercises) {
      expect(e.drawing, `item ${e.number}`).toMatch(new RegExp(`^${String(e.number).padStart(2, '0')}-[a-z0-9-]+\\.webp$`))
      expect(existsSync(new URL(`../public/schools/piano/drawings/${e.drawing}`, import.meta.url)), e.drawing).toBe(true)
    }
  })

  it('gives the child something to play in every item, Learn pages included', () => {
    for (const e of VOLUME_1.exercises) expect(e.notes.length, `item ${e.number}`).toBeGreaterThan(0)
  })

  it('opens every item with a few sentences for the child', () => {
    for (const e of VOLUME_1.exercises) {
      const sentences = e.childLine.split(/(?<=[.!?])\s+/u).filter(Boolean)
      expect(sentences.length, `item ${e.number}: ${e.childLine}`).toBeGreaterThanOrEqual(2)
      expect(e.childLine.length, `item ${e.number}`).toBeGreaterThanOrEqual(90)
    }
  })
})
