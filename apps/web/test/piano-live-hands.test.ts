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
  it('gives a key outside the position to the right hand from middle C up, the left below, nearest finger', () => {
    expect(liveFinger(item(3), 67)).toEqual({ hand: 'right', finger: 5 })
    expect(liveFinger(item(3), 62)).toEqual({ hand: 'right', finger: 2 })
    expect(liveFinger(item(3), 72)).toEqual({ hand: 'right', finger: 5 })
    expect(liveFinger(item(3), 55)).toEqual({ hand: 'left', finger: 4 })
    expect(liveFinger(item(3), 59)).toEqual({ hand: 'left', finger: 2 })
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
