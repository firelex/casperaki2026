import { describe, expect, it } from 'vitest'
import { DEFAULT_GUESS, guessAbc, judge, keyName, pickNote, questions, spelledName, type GuessSettings } from '../src/schools/piano/noteGuess'

const seq = (...xs: number[]) => {
  let i = 0
  return () => xs[i++ % xs.length]!
}
const s = (o: Partial<GuessSettings>): GuessSettings => ({ ...DEFAULT_GUESS, ...o })

describe('guess the notes', () => {
  it('names keys as on a piano book page (C4 is middle C)', () => {
    expect([60, 61, 57, 72, 48].map(keyName)).toEqual(['C4', 'C♯4', 'A3', 'C5', 'C3'])
    expect(spelledName({ pitch: 61, accidental: 'flat' })).toBe('D♭4')
    expect(spelledName({ pitch: 61, accidental: 'sharp' })).toBe('C♯4')
  })
  it('asks white keys on the clefs ticked: treble from middle C up, bass below it', () => {
    const treble = s({ low: 55, high: 64, treble: true, bass: false })
    expect(questions(treble).map((q) => q.pitch)).toEqual([60, 62, 64])
    const bass = s({ low: 55, high: 64, treble: false, bass: true })
    expect(questions(bass).map((q) => q.pitch)).toEqual([55, 57, 59])
  })
  it('adds the black keys as sharps, flats, or both, when ticked', () => {
    const sharps = questions(s({ low: 60, high: 62, sharps: true }))
    expect(sharps).toEqual([{ pitch: 60 }, { pitch: 61, accidental: 'sharp' }, { pitch: 62 }])
    const both = questions(s({ low: 60, high: 62, sharps: true, flats: true }))
    expect(both).toEqual([{ pitch: 60 }, { pitch: 61, accidental: 'sharp' }, { pitch: 61, accidental: 'flat' }, { pitch: 62 }])
  })
  it('picks a question, never the same key twice in a row (unless it is the only one)', () => {
    const r = s({ low: 60, high: 64 })
    expect(pickNote(r, undefined, seq(0))).toEqual({ pitch: 60 })
    expect(pickNote(r, 60, seq(0))).toEqual({ pitch: 62 })
    for (let i = 0; i < 50; i++) expect(pickNote(r, 62, Math.random).pitch).not.toBe(62)
    expect(pickNote(s({ low: 60, high: 60 }), 60, Math.random)).toEqual({ pitch: 60 })
  })
  it('refuses settings with nothing to ask', () => {
    expect(() => pickNote(s({ low: 61, high: 61 }), undefined, Math.random)).toThrow(/nothing to ask/)
    expect(() => pickNote(s({ treble: false, bass: false }), undefined, Math.random)).toThrow(/nothing to ask/)
    expect(() => questions(s({ low: 65, high: 60 }))).toThrow(/lowest/)
  })
  it('writes the note on the grand staff, on its clef, with its accidental', () => {
    expect(guessAbc({ pitch: 61, accidental: 'flat' })).toContain('[V:RH] _D4 |]')
    expect(guessAbc({ pitch: 61, accidental: 'sharp' })).toContain('[V:RH] ^C4 |]')
    expect(guessAbc({ pitch: 55 })).toContain('[V:LH] G,4 |]')
    expect(guessAbc({ pitch: 55 })).toContain('[V:RH] z4 |]')
  })
  it('says whether the key played is the one, or too high or too low', () => {
    expect(judge(64, 64)).toBe('right')
    expect(judge(64, 67)).toBe('higher')
    expect(judge(64, 60)).toBe('lower')
  })
  it('starts on both clefs round middle C, white keys only', () => {
    expect(DEFAULT_GUESS).toEqual({ low: 53, high: 67, treble: true, bass: true, sharps: false, flats: false })
  })
})
