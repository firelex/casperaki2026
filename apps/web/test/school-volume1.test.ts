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

  it('has 21 items numbered 1 to 21, in the planned kinds', () => {
    expect(VOLUME_1.exercises.map((e) => e.number)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1))
    const kinds = 'L L L P P P P P P L P P L P P P P P P C R'.split(' ')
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
    expect(item(14).source).toBe('Beyer Op. 101, No. 1')
    expect(pitches(14)).toEqual([60, 62, 60, 62, 60, 62, 60, 62, 60])
    expect(item(15).source).toBe('Beyer Op. 101, No. 2')
    expect(item(15).meter).toBe(3)
    expect(pitches(15)).toEqual([60, 62, 64, 60, 62, 64, 60])
    expect(item(16).source).toBe('Beyer Op. 101, No. 3')
    expect(pitches(16)).toEqual([64, 62, 60, 64, 62, 60, 64])
    expect(item(17).source).toBe('Beyer Op. 101, No. 4')
    expect(pitches(17)).toEqual([60, 62, 64, 62, 60, 62, 64, 62, 60])
    expect(item(14).notes.map((x) => x.finger)).toEqual([1, 2, 1, 2, 1, 2, 1, 2, 1])
  })

  it('stays on the white keys: no black-key tunes; middle C is found by the two black keys, as a landmark only', () => {
    for (const e of VOLUME_1.exercises) for (const n of e.notes) expect([1, 3, 6, 8, 10], `item ${e.number}`).not.toContain(n.pitch % 12)
    expect(item(3).title).toBe('Finding Middle C')
    expect(item(3).keys).toEqual([60])
    expect(item(4).newThing).toBe('start')
  })

  it('makes every check-up task playable, and the check-up plays its tasks', () => {
    const c = item(20)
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
