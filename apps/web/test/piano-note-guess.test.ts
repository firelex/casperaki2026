import { describe, expect, it } from 'vitest'
import { DEFAULT_RANGE, judge, keyName, pickNote, rangeKeys } from '../src/schools/piano/noteGuess'

const seq = (...xs: number[]) => {
  let i = 0
  return () => xs[i++ % xs.length]!
}

describe('guess the notes', () => {
  it('names keys as on a piano book page (C4 is middle C)', () => {
    expect([60, 61, 57, 72, 48].map(keyName)).toEqual(['C4', 'C♯4', 'A3', 'C5', 'C3'])
  })
  it('offers the keys from the lowest to the highest, white ones only when asked', () => {
    expect(rangeKeys({ low: 60, high: 64, whiteOnly: true })).toEqual([60, 62, 64])
    expect(rangeKeys({ low: 60, high: 64, whiteOnly: false })).toEqual([60, 61, 62, 63, 64])
  })
  it('picks a key in the range, never the one just asked', () => {
    const r = { low: 60, high: 64, whiteOnly: true }
    expect(pickNote(r, undefined, seq(0))).toBe(60)
    expect(pickNote(r, 60, seq(0))).toBe(62)
    for (let i = 0; i < 50; i++) expect(pickNote(r, 62, Math.random)).not.toBe(62)
  })
  it('asks the only key again when the range has one', () => {
    expect(pickNote({ low: 60, high: 60, whiteOnly: true }, 60, Math.random)).toBe(60)
  })
  it('refuses a range with no keys', () => {
    expect(() => pickNote({ low: 61, high: 61, whiteOnly: true }, undefined, Math.random)).toThrow(/no keys/)
    expect(() => rangeKeys({ low: 65, high: 60, whiteOnly: false })).toThrow(/lowest/)
  })
  it('says whether the key played is the one, or too high or too low', () => {
    expect(judge(64, 64)).toBe('right')
    expect(judge(64, 67)).toBe('higher')
    expect(judge(64, 60)).toBe('lower')
  })
  it('starts round middle C, white keys only', () => {
    expect(DEFAULT_RANGE).toEqual({ low: 60, high: 67, whiteOnly: true })
  })
})
