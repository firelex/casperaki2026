import { describe, expect, it } from 'vitest'
import type { SchoolNote } from '../src/schools/piano/exercise'
import { expectedSteps, follow, START, type FollowEvent, type FollowState } from '../src/schools/piano/follow'

const r = (pitch: number, start: number, length = 1): SchoolNote => ({ hand: 'right', pitch, finger: 1, start, length })

// Two bars of 4/4: C D E D | C D E C
const tune = [r(60, 0), r(62, 1), r(64, 2), r(62, 3), r(60, 4), r(62, 5), r(64, 6), r(60, 7)]
const steps = expectedSteps(tune, 4)

/** Plays the pitches in order (each released before the next), returning the events and the last state. */
function play(pitches: number[], from: FollowState = START) {
  let s = from
  const events: FollowEvent[] = []
  for (const p of pitches) {
    const out = follow(steps, s, p, new Set())
    s = out.state
    events.push(out.event)
  }
  return { s, events }
}

describe('the score follower', () => {
  it('groups notes starting together into one step, with its bar', () => {
    const chord = expectedSteps([r(60, 0, 2), { ...r(55, 0, 2), hand: 'left' }, r(62, 2, 2)], 4)
    expect(chord.map((x) => [...x.pitches].sort())).toEqual([[55, 60], [62]])
    expect(steps.map((x) => x.bar)).toEqual([1, 1, 1, 1, 2, 2, 2, 2])
  })
  it('plays through to the end', () => {
    const { s, events } = play([60, 62, 64, 62, 60, 62, 64, 60])
    expect(s.done).toBe(true)
    expect(events.at(-1)).toEqual({ kind: 'done' })
  })
  it('a wrong note keeps the place and counts a miss', () => {
    const { s, events } = play([60, 65])
    expect(events[1]).toEqual({ kind: 'wrong', step: 1, played: 65 })
    expect(s.at).toBe(1)
    expect(s.missesHere).toBe(1)
    const again = play([62], s)
    expect(again.events[0]).toEqual({ kind: 'right', step: 1 })
    expect(again.s.missesHere).toBe(0)
  })
  it('ignores the same key struck again straight after it was right', () => {
    const { s, events } = play([60, 62, 62])
    expect(events[2]).toEqual({ kind: 'ignored' })
    expect(s.at).toBe(2)
  })
  it('lets a skipped note go when the child plays on', () => {
    const { s, events } = play([60, 64])
    expect(events[1]).toEqual({ kind: 'skip', from: 1, to: 3 })
    expect(s.at).toBe(3)
  })
  it('restart from the top', () => {
    const { s, events } = play([60, 62, 64, 62, 60, 62, 64, 60].slice(0, 6).concat([]))
    expect(s.at).toBe(6)
    const back = play([60, 62], s)
    // 60 is also bar 2's first note (step 4): the nearest restart point behind is bar 2's start, then on from there.
    expect(back.events[0]).toEqual({ kind: 'restart', to: 4 })
    expect(back.events[1]).toEqual({ kind: 'right', step: 5 })
  })
  it('restart of the current bar', () => {
    const tune2 = [r(60, 0), r(62, 1), r(64, 2), r(65, 3), r(67, 4), r(65, 5), r(64, 6), r(62, 7)]
    const st = expectedSteps(tune2, 4)
    let s = START
    for (const p of [60, 62, 64, 65, 67, 65]) s = follow(st, s, p, new Set()).state
    const out = follow(st, s, 67, new Set())
    expect(out.event).toEqual({ kind: 'restart', to: 4 })
    const top = follow(st, out.state, 60, new Set())
    expect(top.event).toEqual({ kind: 'restart', to: 0 })
  })
  it('cluster containing the right key', () => {
    // C D E: after C, the child mashes D together with E held down. The D is right, the E while D is held is not wrong.
    const { s } = play([60])
    const d = follow(steps, s, 62, new Set([64]))
    expect(d.event).toEqual({ kind: 'right', step: 1 })
    const e2 = follow(steps, s, 65, new Set([62]))
    expect(e2.event).toEqual({ kind: 'ignored' })
  })
  it('needs every pitch of a chord step', () => {
    const st = expectedSteps([r(60, 0, 2), { ...r(55, 0, 2), hand: 'left' }, r(62, 2, 2)], 4)
    const one = follow(st, START, 60, new Set())
    expect(one.event).toEqual({ kind: 'ignored' })
    expect(one.state.at).toBe(0)
    const both = follow(st, one.state, 55, new Set([60]))
    expect(both.event).toEqual({ kind: 'right', step: 0 })
  })
  it('throws on an empty score', () => {
    expect(() => follow([], START, 60, new Set())).toThrow(/no notes/)
  })
})
