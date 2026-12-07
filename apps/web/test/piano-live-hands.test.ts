import { describe, expect, it } from 'vitest'
import { liveNotes, MIDDLE_C_ANCHORS, playFinger, TYPING_RANGE_ANCHOR, type HandAnchors } from '../src/schools/piano/liveHands'
import { VOLUME_1 } from '../src/schools/piano/volume1'

const item = (n: number) => VOLUME_1.exercises[n - 1]!

/** Plays keys one after another, the hands moving as they need to: the fingers used. */
function play(n: number, pitches: number[], from: HandAnchors = MIDDLE_C_ANCHORS) {
  let anchors = from
  return pitches.map((p) => {
    const out = playFinger(item(n), p, anchors)
    anchors = out.anchors
    return `${out.hand[0]}${out.finger}`
  })
}

describe('the fingers that play the keys the child presses', () => {
  it('uses the item\'s written hand position for its keys', () => {
    expect(play(13, [57])).toEqual(['l3'])
    expect(play(12, [64])).toEqual(['r3'])
    expect(play(3, [61, 63])).toEqual(['r2', 'r3'])
  })
  it('gives middle C to the hand the item is about (the right when both may play it)', () => {
    expect(play(9, [60])).toEqual(['l1'])
    expect(play(23, [60])).toEqual(['r1'])
  })
  it('starts with the thumbs on middle C: C D E F G = 1 2 3 4 5, a black key the finger of the white key beyond it', () => {
    expect(play(12, [60, 61, 62, 63, 64, 65, 66, 67])).toEqual(['r1', 'r2', 'r2', 'r3', 'r3', 'r4', 'r5', 'r5'])
    expect(play(12, [59, 58, 57, 56, 55, 54, 53])).toEqual(['l2', 'l3', 'l3', 'l4', 'l4', 'l5', 'l5'])
  })
  it('moves the hand when a key is beyond the little finger: A then F sharp is 5 then 4, A then F is 5 then 3 (owner)', () => {
    expect(play(1, [69, 66])).toEqual(['r5', 'r4'])
    expect(play(1, [69, 65])).toEqual(['r5', 'r3'])
    // B flat: the little finger goes to B (the white key beyond), so F sharp is then 3
    expect(play(1, [70, 66])).toEqual(['r5', 'r3'])
  })
  it('moves the hand back down when a key is below the thumb', () => {
    expect(play(1, [69, 60, 62])).toEqual(['r5', 'r1', 'r2'])
  })
  it('moves the left hand the same way, mirrored', () => {
    expect(play(1, [52, 55])).toEqual(['l5', 'l3'])
    expect(play(1, [52, 59, 57])).toEqual(['l5', 'l1', 'l2'])
  })
  it('makes the held keys notes sounding now, with far-away anchors that keep the range and both hands', () => {
    const notes = liveNotes(new Map([[64, { hand: 'right', finger: 3 }], [62, { hand: 'right', finger: 2 }]]))
    const now = notes.filter((n) => n.start === 0)
    expect(now.map((n) => [n.pitch, n.hand, n.finger])).toEqual([[64, 'right', 3], [62, 'right', 2]])
    const anchors = notes.filter((n) => n.start >= TYPING_RANGE_ANCHOR)
    expect(anchors.map((n) => [n.pitch, n.hand, n.finger])).toEqual([[53, 'left', undefined], [70, 'right', undefined]])
  })
})
