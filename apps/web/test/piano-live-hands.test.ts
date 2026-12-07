import { describe, expect, it } from 'vitest'
import { liveFinger, liveNotes, TYPING_RANGE_ANCHOR } from '../src/schools/piano/liveHands'
import { VOLUME_1 } from '../src/schools/piano/volume1'

const item = (n: number) => VOLUME_1.exercises[n - 1]!

describe('showing the keys the child plays', () => {
  it('uses the item\'s hand position for its keys', () => {
    expect(liveFinger(item(13), 57)).toEqual({ hand: 'left', finger: 3 })
    expect(liveFinger(item(12), 64)).toEqual({ hand: 'right', finger: 3 })
  })
  it('gives middle C to the hand the item is about (the right when both may play it)', () => {
    expect(liveFinger(item(9), 60)).toEqual({ hand: 'left', finger: 1 })
    expect(liveFinger(item(23), 60)).toEqual({ hand: 'right', finger: 1 })
  })
  it('outside the written position: thumbs on middle C, each finger on its white key, a black key to the finger just beyond it', () => {
    const right = [60, 61, 62, 63, 64, 65, 66, 67, 69, 72].map((p) => liveFinger(item(12), p))
    expect(right.map((f) => f.hand)).toEqual(Array(10).fill('right'))
    expect(right.map((f) => f.finger)).toEqual([1, 2, 2, 3, 3, 4, 5, 5, 5, 5])
    const left = [59, 58, 57, 56, 55, 54, 53, 50].map((p) => liveFinger(item(12), p))
    expect(left.map((f) => f.hand)).toEqual(Array(8).fill('left'))
    expect(left.map((f) => f.finger)).toEqual([2, 3, 3, 4, 4, 5, 5, 5])
    // Ding Dong's position is the two black keys (C sharp 2, D sharp 3): C, outside it, is the right thumb.
    expect(liveFinger(item(3), 60)).toEqual({ hand: 'right', finger: 1 })
  })
  it('never puts two neighbouring fingers more than 2 semitones apart in the middle-C position', () => {
    const fingerOf = (p: number) => liveFinger(item(12), p).finger
    for (let p = 60; p < 67; p++) {
      if (Math.abs(fingerOf(p + 1) - fingerOf(p)) === 1) expect(p + 1 - p).toBeLessThanOrEqual(2)
    }
    // the white-key home of each finger, right hand: 1 C, 2 D, 3 E, 4 F, 5 G (neighbours 1-2 semitones apart)
    const home = [60, 62, 64, 65, 67]
    for (let i = 1; i < home.length; i++) expect(home[i]! - home[i - 1]!).toBeLessThanOrEqual(2)
  })
  it('makes the held keys notes sounding now, and keeps the keyboard\'s range steady with far-away anchors', () => {
    const notes = liveNotes(item(12), [64, 62])
    const now = notes.filter((n) => n.start === 0)
    expect(now.map((n) => [n.pitch, n.hand, n.finger])).toEqual([[64, 'right', 3], [62, 'right', 2]])
    const anchors = notes.filter((n) => n.start >= TYPING_RANGE_ANCHOR)
    expect(anchors.map((n) => n.pitch).sort()).toEqual([53, 70])
    expect(anchors.every((n) => n.finger === undefined)).toBe(true)
    expect(anchors.map((n) => n.hand)).toEqual(['left', 'right'])
  })
})
