// The piano school's fingering rules for pieces (owner 2026-12-20), written out in FINGERING.md. They widen the rules of
// volume 1, where each hand sits in one five-finger position (neighbouring fingers on keys 1 or 2 semitones apart, one
// finger to each key, steps only), to real pieces, where the hand moves: thumb under, fingers over the thumb, stretches
// and chords. A piece's fingers are written by hand the way a printed teaching edition gives them: not on every note,
// but on each hand's first note, wherever the hand moves to a new place, and on chords. These checks catch a finger
// that cannot be right; they do not choose fingers.

/** A note (or chord) of one voice, in playing order, as the checks need it. */
export interface FingeredNote {
  /** Keys sounding, lowest first (MIDI numbers). */
  readonly pitches: readonly number[]
  /** The fingers written on it, in the order written: none, or one for each key, lowest key first. */
  readonly fingers: readonly number[]
  /** A rest comes between this note and the one before it in the voice (the hand is lifted). */
  readonly afterRest: boolean
  /** Played smoothly from the note before it (both inside one slur). */
  readonly legato: boolean
  /** Where the note is, for the problem's message, e.g. "bar 5". */
  readonly where: string
}

/** The widest a child's hand reaches between two fingers (semitones), the lower finger number first: an octave from
 *  thumb to little finger, a sixth from thumb to fourth, and so on. Used for keys played together, and for keys
 *  played one after the other without lifting the hand (legato, no crossing). */
export const STRETCH: Readonly<Record<string, number>> = {
  '1-2': 5,
  '1-3': 7,
  '1-4': 9,
  '1-5': 12,
  '2-3': 4,
  '2-4': 6,
  '2-5': 9,
  '3-4': 4,
  '3-5': 6,
  '4-5': 4,
}

/** The same for a grown pianist's hand (the concert pieces, Henle level 5 and up): a ninth from thumb to little
 *  finger, a seventh from thumb to index finger. */
export const ADULT_STRETCH: Readonly<Record<string, number>> = {
  '1-2': 10,
  '1-3': 11,
  '1-4': 12,
  '1-5': 14,
  '2-3': 5,
  '2-4': 7,
  '2-5': 10,
  '3-4': 5,
  '3-5': 7,
  '4-5': 5,
}

/** Whose hand a piece is fingered for: a child's (the school's pieces) or a grown pianist's (the concert pieces). */
export type HandSize = 'child' | 'adult'

/** The furthest the thumb passes under a finger, or a finger over the thumb, between two notes (semitones). */
export const CROSSING_REACH = 5
export const ADULT_CROSSING_REACH = 7

/** The distance (semitones) from a lower to a higher key that the fingers a and b can hold at once, or reach without
 *  lifting the hand; Infinity for the same finger (it cannot hold two keys). */
function stretch(a: number, b: number, size: HandSize): number {
  if (a === b) return 0
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  const s = (size === 'adult' ? ADULT_STRETCH : STRETCH)[`${lo}-${hi}`]
  if (s === undefined) throw new Error(`fingering: no stretch for fingers ${lo} and ${hi}`)
  return s
}

/** Which way the hand's fingers run up the keyboard: the right hand's numbers rise with the keys, the left's fall. */
const up = (hand: 'right' | 'left') => (hand === 'right' ? 1 : -1)

/** Every rule the fingers of one hand's voice break, as messages naming where. `voice` names it ("right hand"). */
export function checkFingering(hand: 'right' | 'left', voice: string, notes: readonly FingeredNote[], opts: { firstNeedsFinger: boolean; size: HandSize }): string[] {
  const problems: string[] = []
  const reachOf = (a: number, b: number) => stretch(a, b, opts.size)
  const crossingReach = opts.size === 'adult' ? ADULT_CROSSING_REACH : CROSSING_REACH
  const dir = up(hand)
  const first = notes[0]
  // Rule 1: the hand's first note has its finger, so the child knows where to put the hand.
  if (opts.firstNeedsFinger && first && first.fingers.length === 0) problems.push(`${voice}, ${first.where}: the first note has no finger`)
  let prev: { pitch: number; finger: number } | undefined
  let prevNote: FingeredNote | undefined
  for (const n of notes) {
    const at = `${voice}, ${n.where}`
    if (n.fingers.some((f) => !Number.isInteger(f) || f < 1 || f > 5)) problems.push(`${at}: finger ${n.fingers.join(',')} is not 1 to 5`)
    // Rule 2: a chord's fingers are all there or none, one finger to each key.
    if (n.fingers.length > 0 && n.fingers.length !== n.pitches.length) {
      problems.push(`${at}: ${n.fingers.length} finger(s) for ${n.pitches.length} key(s); give every key of a chord its finger, lowest key first`)
      prev = undefined
      prevNote = n
      continue
    }
    if (new Set(n.fingers).size !== n.fingers.length) problems.push(`${at}: the chord uses one finger twice (${n.fingers.join(',')})`)
    // Rule 3: in a chord the fingers run the hand's way (right hand 1 at the bottom, left hand 1 at the top), within
    // the stretch of each pair.
    for (let i = 1; i < n.fingers.length; i++) {
      const lo = n.fingers[i - 1]!
      const hi = n.fingers[i]!
      if ((hi - lo) * dir <= 0) problems.push(`${at}: the chord's fingers ${n.fingers.join(',')} run the wrong way for the ${hand} hand (lowest key first)`)
    }
    for (let i = 0; i < n.fingers.length; i++) {
      for (let j = i + 1; j < n.fingers.length; j++) {
        const apart = n.pitches[j]! - n.pitches[i]!
        const reach = reachOf(n.fingers[i]!, n.fingers[j]!)
        if (apart > reach) problems.push(`${at}: fingers ${n.fingers[i]} and ${n.fingers[j]} cannot hold keys ${apart} semitones apart (at most ${reach})`)
      }
    }
    // From the last fingered single note to this one, when nothing unfingered lies between (only then is it known
    // which finger played the note before).
    if (n.fingers.length === 1 && prev && prevNote && prevNote.fingers.length === 1) {
      const pitch = n.pitches[0]!
      const finger = n.fingers[0]!
      const moved = pitch - prev.pitch
      const apart = Math.abs(moved)
      if (finger === prev.finger) {
        // Rule 4: one finger does not play two different keys a step apart one after the other (the hand would hop
        // instead of the next finger playing it); a jump of a fourth or more, or after a rest, moves the hand on purpose.
        if (apart > 0 && apart < 5 && !n.afterRest) problems.push(`${at}: finger ${finger} plays two keys a step apart one after the other (${prev.pitch} then ${pitch}); use the next finger`)
      } else if (apart > 0) {
        const crossing = (finger - prev.finger) * moved * dir < 0
        if (crossing) {
          // Rule 5: the hand's fingers cross only with the thumb (thumb under, or a finger over the thumb), and not
          // far; the fourth and fifth fingers never cross.
          // Detached and further than a crossing reaches, it is no crossing: the hand jumps to a new place.
          const jump = apart > crossingReach && (!n.legato || n.afterRest)
          if (jump) {
            // the hand is lifted and put down elsewhere: any finger may start the new place
          } else if (finger !== 1 && prev.finger !== 1) problems.push(`${at}: fingers ${prev.finger} then ${finger} cross without the thumb (${prev.pitch} then ${pitch})`)
          else if (apart > crossingReach) problems.push(`${at}: the thumb crosses ${apart} semitones smoothly (${prev.pitch} then ${pitch}); at most ${crossingReach}`)
          else if (finger === 5 || prev.finger === 5) problems.push(`${at}: the fifth finger crosses the thumb (${prev.pitch} then ${pitch})`)
        } else if (n.legato && !n.afterRest) {
          // Rule 6: played smoothly without crossing, the two keys lie within the stretch of the two fingers.
          const reach = reachOf(prev.finger, finger)
          if (apart > reach) problems.push(`${at}: fingers ${prev.finger} then ${finger} cannot reach ${apart} semitones smoothly (at most ${reach})`)
        }
      }
    }
    prev = n.fingers.length === 1 ? { pitch: n.pitches[0]!, finger: n.fingers[0]! } : undefined
    prevNote = n
  }
  return problems
}
