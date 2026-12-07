import { describe, expect, it } from 'vitest'
import type { SchoolNote } from '../src/schools/piano/exercise'
import { expectedSteps, follow, START, type Expected, type FollowEvent, type FollowState } from '../src/schools/piano/follow'
import { VOLUME_1 } from '../src/schools/piano/volume1'

const r = (pitch: number, start: number, length = 1): SchoolNote => ({ hand: 'right', pitch, finger: 1, start, length })

// Two bars of 4/4: C D E D | C D E C
const tune = [r(60, 0), r(62, 1), r(64, 2), r(62, 3), r(60, 4), r(62, 5), r(64, 6), r(60, 7)]
const steps = expectedSteps(tune, 4)
const stepsOf = (n: number) => {
  const e = VOLUME_1.exercises[n - 1]!
  return expectedSteps(e.notes, e.meter)
}

/** Half a second between notes: a small child's pace. */
const GAP = 500
let clock = 0
const tick = (ms = GAP) => (clock += ms)
/** Plays the pitches in order (each released before the next, GAP ms apart): the events and the last state. */
function play(pitches: number[], from: FollowState = START, st: readonly Expected[] = steps) {
  let s = from
  const events: FollowEvent[] = []
  for (const p of pitches) {
    const out = follow(st, s, p, new Set(), tick())
    s = out.state
    events.push(out.event)
  }
  return { s, events }
}
const pitchesOf = (st: readonly Expected[], from: number, to: number) => st.slice(from, to).map((x) => x.pitches[0]!)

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
  it('ignores the same key bounced again within 300 ms, but counts it when pressed again later', () => {
    const { s } = play([60, 62])
    const bounce = follow(steps, s, 62, new Set(), tick(150))
    expect(bounce.event).toEqual({ kind: 'ignored' })
    const again = follow(steps, bounce.state, 62, new Set(), tick())
    expect(again.event).toEqual({ kind: 'wrong', step: 2, played: 62 })
  })
  it('a child stuck pressing the previous key gets corrected every time (Beyer No. 1)', () => {
    const st = stepsOf(18) // C D C D ...
    const { events } = play([60, 60, 60, 60], START, st)
    expect(events.slice(1).map((e) => e.kind)).toEqual(['wrong', 'wrong', 'wrong'])
  })
  it('lets a skipped note go once the child plays on', () => {
    const st = expectedSteps([r(60, 0), r(62, 1), r(64, 2), r(65, 3), r(67, 4), r(65, 5), r(64, 6), r(62, 7)], 4)
    const { s, events } = play([60, 64, 65], START, st)
    expect(events[1]).toEqual({ kind: 'ignored' })
    expect(events[2]).toEqual({ kind: 'skip', from: 1, to: 4 })
    expect(s.at).toBe(4)
  })
  it('restart from the top: confirmed by the next note, then followed from there', () => {
    const { s } = play([60, 62, 64, 62, 60, 62])
    const back = play([60, 62, 64], s)
    expect(back.events).toEqual([{ kind: 'ignored' }, { kind: 'restart', to: 0 }, { kind: 'right', step: 2 }])
  })
  it('restart of the current bar', () => {
    const st = expectedSteps([r(60, 0), r(62, 1), r(64, 2), r(65, 3), r(67, 4), r(65, 5), r(64, 6), r(62, 7)], 4)
    const { s } = play([60, 62, 64, 65, 67, 65], START, st)
    const back = play([67, 65], s, st)
    expect(back.events).toEqual([{ kind: 'ignored' }, { kind: 'restart', to: 4 }])
  })
  it('restart from the top of Mary, mid-piece, with no false corrections', () => {
    const st = stepsOf(15)
    const { s } = play(pitchesOf(st, 0, 10), START, st)
    const back = play(pitchesOf(st, 0, 8), s, st)
    expect(back.events[1]).toEqual({ kind: 'restart', to: 0 })
    expect(back.events.filter((e) => e.kind === 'wrong' || e.kind === 'restart')).toEqual([{ kind: 'restart', to: 0 }])
    expect(back.s.at).toBe(8)
  })
  it('restart from the top of Little Boat says so once, not at every bar', () => {
    const st = stepsOf(23)
    const { s } = play(pitchesOf(st, 0, 14), START, st)
    const back = play(pitchesOf(st, 0, 6), s, st)
    expect(back.events.filter((e) => e.kind === 'restart')).toEqual([{ kind: 'restart', to: 0 }])
    expect(back.events.some((e) => e.kind === 'wrong')).toBe(false)
  })
  it('a note that looks like a restart but is not confirmed is a wrong note (Beyer No. 2, C when E is due)', () => {
    const st = stepsOf(19) // C D E | C D E | C
    const { s } = play([60, 62], START, st)
    const out = play([60, 60], s, st)
    expect(out.events[0]).toEqual({ kind: 'ignored' })
    expect(out.events[1]!.kind).toBe('wrong')
    expect(out.s.at).toBe(2)
  })
  it('cluster containing the right key, the right key first: the extra key is ignored', () => {
    const st = stepsOf(19)
    const { s } = play([60], START, st)
    const d = follow(st, s, 62, new Set(), tick())
    expect(d.event).toEqual({ kind: 'right', step: 1 })
    const extra = follow(st, d.state, 60, new Set([62]), tick(20))
    expect(extra.event).toEqual({ kind: 'ignored' })
    const black = follow(st, d.state, 63, new Set([62]), tick(20))
    expect(black.event).toEqual({ kind: 'ignored' })
  })
  it('cluster containing the right key, the right key second: one wrong at most, then right', () => {
    const { s } = play([60])
    const extra = follow(steps, s, 63, new Set(), tick())
    const d = follow(steps, extra.state, 62, new Set([63]), tick(20))
    expect(d.event).toEqual({ kind: 'right', step: 1 })
  })
  it('needs every pitch of a chord step', () => {
    const st = expectedSteps([r(60, 0, 2), { ...r(55, 0, 2), hand: 'left' }, r(62, 2, 2)], 4)
    const one = follow(st, START, 60, new Set(), tick())
    expect(one.event).toEqual({ kind: 'ignored' })
    expect(one.state.at).toBe(0)
    const both = follow(st, one.state, 55, new Set([60]), tick(20))
    expect(both.event).toEqual({ kind: 'right', step: 0 })
  })
  it('throws on an empty score', () => {
    expect(() => follow([], START, 60, new Set(), tick())).toThrow(/no notes/)
  })
})
