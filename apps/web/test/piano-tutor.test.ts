import { describe, expect, it } from 'vitest'
import { BANK, LinePicker, MIN_LINES, noteName, SITUATIONS, fill } from '../src/schools/piano/lines'
import { START_TUTOR, tutorStep, type StepInfo, type TutorAction, type TutorState } from '../src/schools/piano/tutor'
import type { FollowEvent } from '../src/schools/piano/follow'

const D: StepInfo = { pitch: 62, hand: 'right', finger: 2, endsLine: false }
const handOf = (p: number): 'right' | 'left' => (p >= 60 ? 'right' : 'left')

function run(events: [FollowEvent, StepInfo][], from: TutorState = START_TUTOR) {
  let t = from
  const actions: (TutorAction | undefined)[] = []
  for (const [ev, info] of events) {
    const out = tutorStep(t, ev, info, handOf)
    t = out.state
    actions.push(out.action)
  }
  return { t, actions }
}
const right = (step: number, info: StepInfo = D): [FollowEvent, StepInfo] => [{ kind: 'right', step }, info]
const wrong = (played: number, info: StepInfo = D): [FollowEvent, StepInfo] => [{ kind: 'wrong', step: 1, played }, info]

describe('the tutor', () => {
  it('stays silent during a run of right notes in the middle of a line', () => {
    const { actions } = run([right(0), right(1), right(2)])
    expect(actions).toEqual([undefined, undefined, undefined])
  })
  it('says a good start after four right notes from the start, once', () => {
    const { actions } = run([right(0), right(1), right(2), right(3), right(4), right(5), right(6), right(7)])
    expect(actions.filter(Boolean).map((a) => a!.say)).toEqual(['goodStart'])
    expect(actions[3]!.say).toBe('goodStart')
  })
  it('praises the end of a line', () => {
    const { actions } = run([right(0, { ...D, endsLine: true })])
    expect(actions[0]!.say).toBe('lineDone')
  })
  it('escalates at the same step: tell, show, then play it', () => {
    const { actions } = run([wrong(64), wrong(64), wrong(64), wrong(64)])
    expect(actions[0]!.say).toBe('wrongHigher')
    expect(actions[0]!.slots).toEqual({ note: 'D', finger: '2', hand: 'right' })
    expect(actions[1]).toMatchObject({ say: 'show', highlight: 62 })
    expect(actions[2]).toMatchObject({ say: 'playIt', highlight: 62, playPitch: 62 })
    expect(actions[3]).toMatchObject({ say: 'playIt', playPitch: 62 })
  })
  it('starts again from telling after the right note', () => {
    const { actions } = run([wrong(64), wrong(64), right(1), wrong(67, { ...D, pitch: 64, finger: 3 })])
    expect(actions[3]!.say).toBe('wrongHigher')
  })
  it('names the direction, a black key and the other hand', () => {
    expect(run([wrong(60)]).actions[0]!.say).toBe('wrongLower')
    expect(run([wrong(63)]).actions[0]!.say).toBe('blackInsteadOfWhite')
    expect(run([wrong(57)]).actions[0]!.say).toBe('wrongHand')
  })
  it('says the piece is done, and that it was done with help after a show', () => {
    expect(run([[{ kind: 'done' }, D]]).actions[0]!.say).toBe('pieceDone')
    expect(run([wrong(64), wrong(64), [{ kind: 'done' }, D]]).actions[2]!.say).toBe('pieceDoneWithHelp')
  })
  it('notices a restart and keeps quiet on skips and ignored keys', () => {
    const { actions } = run([[{ kind: 'restart', to: 0 }, D], [{ kind: 'skip', from: 1, to: 3 }, D], [{ kind: 'ignored' }, D]])
    expect(actions[0]!.say).toBe('restart')
    expect(actions.slice(1)).toEqual([undefined, undefined])
  })
})

describe('the line bank', () => {
  it('has at least its minimum number of lines for every situation', () => {
    for (const s of SITUATIONS) expect(BANK[s].length, s).toBeGreaterThanOrEqual(MIN_LINES[s])
  })
  it('uses only known slots, and no line twice', () => {
    for (const s of SITUATIONS) {
      expect(new Set(BANK[s]).size, s).toBe(BANK[s].length)
      for (const line of BANK[s]) {
        for (const m of line.matchAll(/\{(\w+)\}/gu)) expect(['note', 'finger', 'hand'], `${s}: ${line}`).toContain(m[1])
      }
    }
  })
  it('never says "wrong" or "no"', () => {
    for (const s of SITUATIONS) for (const line of BANK[s]) expect(line, line).not.toMatch(/\bwrong\b|^no\b/iu)
  })
  it('never repeats a line within its recent window', () => {
    let seed = 1
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const picker = new LinePicker(BANK, rng, 20)
    const seen: string[] = []
    for (let i = 0; i < 1000; i++) seen.push(picker.pick('lineDone'))
    const window = Math.min(20, BANK.lineDone.length - 1)
    for (let i = window; i < seen.length; i++) expect(seen.slice(i - window, i)).not.toContain(seen[i])
  })
  it('fills slots, and throws when one is missing', () => {
    expect(fill('Use finger {finger} for {note}.', { finger: '3', note: 'E' })).toBe('Use finger 3 for E.')
    expect(() => fill('Find {note}.', {})).toThrow(/note/)
  })
  it('names notes for children', () => {
    expect([60, 61, 62, 71, 72].map(noteName)).toEqual(['C', 'C sharp', 'D', 'B', 'C'])
  })
})
