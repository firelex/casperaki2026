// A piece's voices as the fingering checks (fingering.ts) read them: from the tune abcjs parsed out of the piece's ABC,
// each staff's voices note by note, with the keys (MIDI numbers), the fingers written on them (!1! to !5!), rests and
// slurs. The top staff is the right hand's, the bottom staff the left hand's.

import type abcjs from 'abcjs'

import { checkFingering, type FingeredNote, type HandSize } from './fingering'

const FINGER = /^[1-5]$/u
const ORNAMENTS = new Set(['trill', 'mordent', 'lowermordent', 'uppermordent', 'pralltriller', 'turn', 'turnx', 'invertedturn', 'invertedturnx'])

interface MidiNote {
  readonly pitch: number
  readonly duration: number
}
interface NoteElement {
  el_type: string
  rest?: unknown
  pitches?: { startSlur?: unknown[]; endSlur?: unknown[]; endTie?: boolean; startTie?: unknown }[]
  startSlur?: unknown[]
  endSlur?: unknown[]
  decoration?: string[]
  midiPitches?: MidiNote[]
}

/** The keys a note element sounds, lowest first. abcjs lays them out when the tune's audio is set up; an ornamented note
 *  (a trill, a mordent) plays several, and its own key is the one held longest. */
function keysOf(e: NoteElement, where: string): number[] {
  const midi = e.midiPitches
  // Keys held by a tie from the chord before are not struck again; abcjs plays them anyway when the tie does not join
  // (another voice's note, or a different accidental), so it plays between the new keys and all the written ones.
  const total = e.pitches?.length ?? 0
  const struck = (e.pitches ?? []).filter((p) => p.endTie !== true).length
  if (!midi || midi.length === 0) throw new Error(`${where}: abcjs gave the note no keys (was the tune's audio set up?)`)
  if ((e.decoration ?? []).some((d) => ORNAMENTS.has(d)) && total === 1) {
    return [midi.reduce((a, b) => (b.duration > a.duration ? b : a)).pitch]
  }
  const keys = [...new Set(midi.map((m) => m.pitch))].sort((a, b) => a - b)
  if (keys.length < struck || keys.length > total) throw new Error(`${where}: ${total} written key(s), ${struck} of them struck, but abcjs plays ${keys.length}`)
  return keys
}

/** Each voice of the tune (staff 1 voice 1, …) in playing order, written repeats not taken. */
export function pieceVoices(tune: abcjs.TuneObject): { hand: 'right' | 'left'; name: string; notes: FingeredNote[] }[] {
  const voices = new Map<string, { hand: 'right' | 'left'; name: string; notes: FingeredNote[]; bar: number; slur: number; rest: boolean }>()
  for (const line of tune.lines) {
    if (!line.staff) continue
    const staffs = line.staff
    if (staffs.length > 2) throw new Error(`pieceVoices: ${staffs.length} staves; a piano piece has two`)
    staffs.forEach((staff, si) => {
      staff.voices!.forEach((voice, vi) => {
        const id = `${si}:${vi}`
        const hand = si === 0 ? 'right' : 'left'
        let v = voices.get(id)
        if (!v) {
          v = { hand, name: `${hand} hand${vi > 0 ? ` (voice ${vi + 1})` : ''}`, notes: [], bar: 1, slur: 0, rest: false }
          voices.set(id, v)
        }
        for (const raw of voice as unknown as NoteElement[]) {
          if (raw.el_type === 'bar') {
            v.bar++
            continue
          }
          if (raw.el_type !== 'note') continue
          if (raw.rest) {
            v.rest = true
            continue
          }
          const where = `bar ${v.bar}`
          const pitches = raw.pitches ?? []
          const starts = (raw.startSlur?.length ?? 0) + pitches.reduce((s, p) => s + (p.startSlur?.length ?? 0), 0)
          const ends = (raw.endSlur?.length ?? 0) + pitches.reduce((s, p) => s + (p.endSlur?.length ?? 0), 0)
          const legato = v.slur > 0
          v.slur += starts
          v.slur = Math.max(0, v.slur - ends)
          // A note tied from the one before is not struck again: the hand holds it.
          if (pitches.length > 0 && pitches.every((p) => p.endTie === true)) continue
          const fingers = (raw.decoration ?? []).filter((d) => FINGER.test(d)).map(Number)
          // abcjs plays nothing for a few written notes (a key another voice already holds): with no finger on it, the
          // note is passed over, and the next fingered note is compared with nothing before it.
          if (!raw.midiPitches || raw.midiPitches.length === 0) {
            if (fingers.length > 0) throw new Error(`${v.name}, ${where}: a fingered note that abcjs does not play`)
            v.notes.push({ pitches: [], fingers: [], afterRest: v.rest, legato, where })
            v.rest = false
            continue
          }
          // A chord partly held from the one before (abcjs plays fewer keys than are written): which written finger
          // belongs to which struck key cannot be told.
          if (fingers.length > 0 && new Set(raw.midiPitches.map((m) => m.pitch)).size < pitches.length) throw new Error(`${v.name}, ${where}: fingers on a chord whose keys are partly tied from the chord before; finger the chord where it is first struck`)
          v.notes.push({ pitches: keysOf(raw, `${v.name}, ${where}`), fingers, afterRest: v.rest, legato, where })
          v.rest = false
        }
      })
    })
  }
  return [...voices.values()].map(({ hand, name, notes }) => ({ hand, name, notes }))
}

/** Every fingering rule a tune breaks (FINGERING.md). */
export function checkPieceFingering(tune: abcjs.TuneObject, size: HandSize): string[] {
  const voices = pieceVoices(tune).filter((v) => v.notes.length > 0)
  // Each hand's main voice (the one with the most notes) must start with a finger; a second voice that comes in for a
  // few bars goes on from where the hand already is.
  const main = new Set((['right', 'left'] as const).map((h) => voices.filter((v) => v.hand === h).sort((a, b) => b.notes.length - a.notes.length)[0]))
  return voices.flatMap((v) => checkFingering(v.hand, v.name, v.notes, { firstNeedsFinger: main.has(v), size }))
}
