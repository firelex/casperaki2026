// The keys the child plays, shown as they play them (owner 2026-12-07): lit on the flat keyboard, pressed by the 3D
// hands. A key held down becomes a note sounding now, played by the hand and finger the item's position gives it.

import type { FingeredNote, Hand } from '../../editor/sequencer/pianoHandMotion'
import type { Exercise } from './exercise'

/** Where the range anchors sit (in beats): far beyond any piece, so they set the keyboard's range but never sound. */
export const TYPING_RANGE_ANCHOR = 100_000
/** The lowest and highest keys the computer keys play (typing.ts): the keyboard always shows them. */
const RANGE = [53, 70] as const

/** Where each hand's thumb sits (a white key). The hands start with both thumbs on middle C (owner 2026-12-07). */
export interface HandAnchors {
  readonly right: number
  readonly left: number
}
export const MIDDLE_C_ANCHORS: HandAnchors = { right: 60, left: 60 }

const isBlack = (p: number) => [1, 3, 6, 8, 10].includes(((p % 12) + 12) % 12)
/** The white key `n` white keys above (n > 0) or below (n < 0) a white key. */
function whiteStep(from: number, n: number): number {
  let p = from
  for (let k = 0; k < Math.abs(n); k++) {
    p += Math.sign(n)
    while (isBlack(p)) p += Math.sign(n)
  }
  return p
}

/** The finger of `pitch` for a hand whose thumb sits on `anchor`, moving the hand when the key is out of its reach:
 *  past the little finger, the hand moves so the little finger plays it; behind the thumb, so the thumb does. Each
 *  finger has a white key; a black key takes the finger of the white key just beyond it (towards the little finger),
 *  so two neighbouring fingers are never more than 2 semitones apart. */
function handFinger(hand: Hand, anchor: number, pitch: number): { finger: number; anchor: number } {
  const out = hand === 'right' ? 1 : -1
  // The white key a black key is played as: the next one towards the little finger.
  const asWhite = (p: number) => (isBlack(p) ? p + out : p)
  let thumb = anchor
  const pinky = () => whiteStep(thumb, 4 * out)
  const w = asWhite(pitch)
  if ((w - pinky()) * out > 0) thumb = whiteStep(w, -4 * out)
  // Behind the thumb: the thumb goes to the key (to the white key below a black one, which finger 2 then plays).
  if ((pitch - thumb) * out < 0) thumb = isBlack(pitch) ? pitch - out : pitch
  for (let f = 0; f < 5; f++) if (whiteStep(thumb, f * out) === asWhite(pitch)) return { finger: f + 1, anchor: thumb }
  throw new Error(`handFinger: key ${pitch} is not under the ${hand} hand with the thumb on ${thumb}`)
}

/** The hand and finger that play `pitch` in this item, and where the hands are after it. A key of the item's written
 *  position takes its written finger while that hand has not moved; any other key the hand (right from middle C up,
 *  left below) and finger worked out from where the hands are. */
export function playFinger(e: Exercise, pitch: number, anchors: HandAnchors): { hand: Hand; finger: number; anchors: HandAnchors } {
  // The written position holds while that hand is where it started; once the child has moved it, the hand decides.
  const home = (h: Hand) => anchors[h] === MIDDLE_C_ANCHORS[h]
  const moved = (hand: Hand) => {
    const m = handFinger(hand, anchors[hand], pitch)
    return { hand, finger: m.finger, anchors: { ...anchors, [hand]: m.anchor } }
  }
  const r = e.position.right[pitch]
  const l = e.position.left[pitch]
  if (r !== undefined && l !== undefined) {
    // Both hands have it (middle C): the hand the item's notes are for, the right when both play.
    const hand: Hand = e.notes.some((n) => n.hand === 'left') && !e.notes.some((n) => n.hand === 'right') ? 'left' : 'right'
    return home(hand) ? { hand, finger: hand === 'right' ? r : l, anchors } : moved(hand)
  }
  if (r !== undefined && home('right')) return { hand: 'right', finger: r, anchors }
  if (l !== undefined && home('left')) return { hand: 'left', finger: l, anchors }
  return moved(r !== undefined ? 'right' : l !== undefined ? 'left' : pitch >= 60 ? 'right' : 'left')
}

/** The held keys (with the hand and finger each was played with) as notes sounding now (start 0), plus two far-away
 *  notes, one per hand (no finger: never played), that keep the keyboard's range steady and both hands on screen. */
export function liveNotes(held: ReadonlyMap<number, { readonly hand: Hand; readonly finger: number }>): FingeredNote[] {
  const now = [...held].map(([pitch, f]) => ({ pitch, start: 0, length: TYPING_RANGE_ANCHOR / 2, hand: f.hand, finger: f.finger }))
  const anchors: FingeredNote[] = [
    { pitch: RANGE[0], start: TYPING_RANGE_ANCHOR, length: 1, hand: 'left' },
    { pitch: RANGE[1], start: TYPING_RANGE_ANCHOR, length: 1, hand: 'right' },
  ]
  return [...now, ...anchors]
}
