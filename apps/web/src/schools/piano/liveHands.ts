// The keys the child plays, shown as they play them (owner 2026-12-07): lit on the flat keyboard, pressed by the 3D
// hands. A key held down becomes a note sounding now, played by the hand and finger the item's position gives it.

import type { FingeredNote, Hand } from '../../editor/sequencer/pianoHandMotion'
import type { Exercise } from './exercise'

/** Where the range anchors sit (in beats): far beyond any piece, so they set the keyboard's range but never sound. */
export const TYPING_RANGE_ANCHOR = 100_000
/** The lowest and highest keys the computer keys play (typing.ts): the keyboard always shows them. */
const RANGE = [53, 70] as const

const WHITE = [0, 2, 4, 5, 7, 9, 11]
/** White keys between two keys (a black key counts as the white key below it). */
function whiteSteps(from: number, to: number): number {
  const idx = (p: number) => Math.floor(p / 12) * 7 + WHITE.filter((w) => w <= ((p % 12) + 12) % 12).length - 1
  return idx(to) - idx(from)
}

/** The hand and finger that play `pitch` in this item. */
export function liveFinger(e: Exercise, pitch: number): { hand: Hand; finger: number } {
  const r = e.position.right[pitch]
  const l = e.position.left[pitch]
  if (r !== undefined && l !== undefined) {
    // Both hands have it (middle C): the hand the item's notes are for, the right when both play.
    const left = e.notes.some((n) => n.hand === 'left')
    const right = e.notes.some((n) => n.hand === 'right')
    return left && !right ? { hand: 'left', finger: l } : { hand: 'right', finger: r }
  }
  if (r !== undefined) return { hand: 'right', finger: r }
  if (l !== undefined) return { hand: 'left', finger: l }
  // Outside the position: thumb on middle C, each finger a white key further out.
  const hand: Hand = pitch >= 60 ? 'right' : 'left'
  const steps = hand === 'right' ? whiteSteps(60, pitch) : whiteSteps(pitch, 60)
  return { hand, finger: Math.min(5, Math.max(1, steps + 1)) }
}

/** The held keys as notes sounding now (start 0), plus two far-away notes, one per hand (no finger: never played),
 *  that keep the keyboard's range steady and both hands on screen. */
export function liveNotes(e: Exercise, held: readonly number[]): FingeredNote[] {
  const now = held.map((pitch) => ({ pitch, start: 0, length: TYPING_RANGE_ANCHOR / 2, ...liveFinger(e, pitch) }))
  const anchors: FingeredNote[] = [
    { pitch: RANGE[0], start: TYPING_RANGE_ANCHOR, length: 1, hand: 'left' },
    { pitch: RANGE[1], start: TYPING_RANGE_ANCHOR, length: 1, hand: 'right' },
  ]
  return [...now, ...anchors]
}
