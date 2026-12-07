// The keys the child plays, shown as they play them (owner 2026-12-07): lit on the flat keyboard, pressed by the 3D
// hands. A key held down becomes a note sounding now, played by the hand and finger the item's position gives it.

import type { FingeredNote, Hand } from '../../editor/sequencer/pianoHandMotion'
import type { Exercise } from './exercise'

/** Where the range anchors sit (in beats): far beyond any piece, so they set the keyboard's range but never sound. */
export const TYPING_RANGE_ANCHOR = 100_000
/** The lowest and highest keys the computer keys play (typing.ts): the keyboard always shows them. */
const RANGE = [53, 70] as const

/** Each finger's home key with the thumbs on middle C (owner 2026-12-07): right hand C D E F G, left hand C B A G F;
 *  neighbouring fingers are 1 or 2 semitones apart. */
const RIGHT_HOMES = [60, 62, 64, 65, 67]
const LEFT_HOMES = [60, 59, 57, 55, 53]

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
  // Outside the written position: the thumbs on middle C; a key takes the finger whose home it is, a black key the finger
  // of the white key just beyond it (C sharp: 2, F sharp: 5), a key past the little finger's home the little finger.
  if (pitch >= 60) {
    const i = RIGHT_HOMES.findIndex((home) => home >= pitch)
    return { hand: 'right', finger: i < 0 ? 5 : i + 1 }
  }
  const i = LEFT_HOMES.findIndex((home) => home <= pitch)
  return { hand: 'left', finger: i < 0 ? 5 : i + 1 }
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
