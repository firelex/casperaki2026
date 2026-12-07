import { describe, expect, it } from 'vitest'
import { VOLUME_1 } from '../src/schools/piano/volume1'
import { beatOf, handOfIn, hear, namedBeat, newListen } from '../src/schools/piano/listening'

const item = (n: number) => VOLUME_1.exercises[n - 1]!
let clock = 0
const t = () => (clock += 500)

describe('listening to a child play an exercise', () => {
  it('starts at the first note, and the beat shown is the next note to play', () => {
    const e = item(18) // Tick, Tock: C D C D C D C D C
    const m = newListen(e)
    expect(beatOf(m)).toBe(0)
    const a = hear(m, 60, new Set(), t()).model
    expect(beatOf(a)).toBe(1)
  })

  it('follows a wrong note, a restart and the end, with the tutor\'s words', () => {
    const e = item(18)
    let m = newListen(e)
    const says: (string | undefined)[] = []
    for (const p of [60, 62, 60, 64, 62, 60]) {
      const out = hear(m, p, new Set(), t())
      m = out.model
      says.push(out.action?.say)
    }
    // 64 at the 4th note (D expected) is too high; then D is right; then 60 is right (step 5).
    expect(says[3]).toBe('wrongHigher')
    expect(beatOf(m)).toBe(5)
    // The child goes back to the start of the bar 1... C is also step 6's key, so it is played on.
    const back = hear(m, 64, new Set(), t())
    expect(back.action?.say).toBe('wrongHigher')
    let end = m
    for (const p of [62, 60, 62, 60]) end = hear(end, p, new Set(), t()).model
    expect(end.follow.done).toBe(true)
    expect(beatOf(end)).toBeUndefined()
  })

  it('ticks check-up tasks as their notes are heard', () => {
    const c = item(24)
    let m = newListen(c)
    const ticks: number[] = []
    for (const p of [60, 60, 60, 62, 64, 60, 59, 57]) {
      const out = hear(m, p, new Set(), t())
      m = out.model
      if (out.ticked !== undefined) ticks.push(out.ticked)
    }
    expect(ticks).toEqual([0, 1, 2, 3])
    expect(m.ticks).toEqual([true, true, true, true])
  })

  it('knows which hand a key belongs to in the position (middle C is both)', () => {
    const e = item(23)
    expect(handOfIn(e, 64)).toBe('right')
    expect(handOfIn(e, 57)).toBe('left')
    expect(handOfIn(e, 60)).toBeUndefined()
  })

  it('throws for an item with nothing to play', () => {
    expect(() => newListen({ ...item(1), notes: [] })).toThrow(/nothing to play/)
  })
})

describe('what stays on screen', () => {
  it('a right note with nothing new to say clears the last correction', () => {
    let m = newListen(VOLUME_1.exercises[17]!)
    m = hear(m, 60, new Set(), 100_000).model
    const wrong = hear(m, 64, new Set(), 100_500)
    expect(wrong.action?.say).toBe('wrongHigher')
    expect(wrong.settled).toBe(false)
    const right = hear(wrong.model, 62, new Set(), 101_000)
    expect(right.action).toBeUndefined()
    expect(right.settled).toBe(true)
  })
})

describe('naming notes (playing without Start listening): the score lights the note played', () => {
  const finger = VOLUME_1.exercises[0]! // C D E F G
  it('lights the first note with that key', () => {
    expect(namedBeat(finger.notes, 64, undefined)).toBe(2)
    expect(namedBeat(finger.notes, 60, undefined)).toBe(0)
  })
  it('goes on from the note lit last, round to the start', () => {
    const mary = VOLUME_1.exercises[14]!.notes // E D C D E E E ...
    expect(namedBeat(mary, 64, 0)).toBe(4)
    expect(namedBeat(mary, 64, 4)).toBe(5)
    expect(namedBeat(mary, 60, 30)).toBe(2)
  })
  it('lights nothing for a key the piece does not have', () => {
    expect(namedBeat(finger.notes, 61, undefined)).toBeUndefined()
  })
})
