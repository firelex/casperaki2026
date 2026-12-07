// Guess the notes (owner 2026-12-07): a note is shown on the staff, the child plays its key. What is asked: the keys
// from the lowest to the highest, on the clefs ticked (treble from middle C up, bass below it), the white keys, and the
// black keys written as sharps, flats, or both, when ticked.

export interface GuessSettings {
  readonly low: number
  readonly high: number
  readonly treble: boolean
  readonly bass: boolean
  readonly sharps: boolean
  readonly flats: boolean
}

/** One question: a key, and how a black key is written. */
export interface Question {
  readonly pitch: number
  readonly accidental?: 'sharp' | 'flat'
}

/** Both clefs round middle C (F3 to G4, the keys the computer keys play), white keys only. */
export const DEFAULT_GUESS: GuessSettings = { low: 53, high: 67, treble: true, bass: true, sharps: false, flats: false }
/** The keys the range sliders reach: C2 to C6. */
export const SLIDER_LOW = 36
export const SLIDER_HIGH = 84

const BLACK = new Set([1, 3, 6, 8, 10])
const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B']
const LETTERS = 'CDEFGAB'

export const isBlack = (pitch: number): boolean => BLACK.has(((pitch % 12) + 12) % 12)
const octaveOf = (pitch: number) => Math.floor(pitch / 12) - 1

/** "C4" for middle C, "C♯4" above it. */
export function keyName(pitch: number): string {
  return `${SHARP_NAMES[((pitch % 12) + 12) % 12]}${octaveOf(pitch)}`
}

/** A question's name as written: "D♭4" or "C♯4". */
export function spelledName(q: Question): string {
  const names = q.accidental === 'flat' ? FLAT_NAMES : SHARP_NAMES
  return `${names[((q.pitch % 12) + 12) % 12]}${octaveOf(q.pitch)}`
}

/** Everything the settings ask, lowest first (a black key once per spelling ticked). */
export function questions(g: GuessSettings): Question[] {
  if (g.low > g.high) throw new Error(`questions: the lowest key (${keyName(g.low)}) is above the highest (${keyName(g.high)})`)
  const out: Question[] = []
  for (let p = g.low; p <= g.high; p++) {
    if (p >= 60 ? !g.treble : !g.bass) continue
    if (!isBlack(p)) out.push({ pitch: p })
    else {
      if (g.sharps) out.push({ pitch: p, accidental: 'sharp' })
      if (g.flats) out.push({ pitch: p, accidental: 'flat' })
    }
  }
  return out
}

/** A question at random, not on the key just asked (unless that is the only key). */
export function pickNote(g: GuessSettings, previous: number | undefined, rng: () => number): Question {
  const all = questions(g)
  if (all.length === 0) throw new Error(`pickNote: nothing to ask from ${keyName(g.low)} to ${keyName(g.high)} with these clefs and keys`)
  const keys = new Set(all.map((q) => q.pitch))
  const choices = keys.size > 1 ? all.filter((q) => q.pitch !== previous) : all
  return choices[Math.min(choices.length - 1, Math.floor(rng() * choices.length))]!
}

/** The note as ABC on the grand staff: on the treble staff from middle C up, the bass staff below; a whole note. */
export function guessAbc(q: Question): string {
  const pc = ((q.pitch % 12) + 12) % 12
  const name = (q.accidental === 'flat' ? FLAT_NAMES : SHARP_NAMES)[pc]!
  const letter = name[0]!
  // The octave belongs to the letter (B♯ and C♭ are never asked, so the letter's octave is the key's).
  const octave = octaveOf(q.pitch)
  if (!LETTERS.includes(letter)) throw new Error(`guessAbc: no letter for ${name}`)
  const acc = name.length > 1 ? (name[1] === '♯' ? '^' : '_') : ''
  const abcLetter = octave >= 5 ? letter.toLowerCase() + "'".repeat(octave - 5) : letter + ','.repeat(4 - octave)
  const note = `${acc}${abcLetter}4`
  const treble = q.pitch >= 60
  return [
    'X:1',
    'L:1/4',
    'M:4/4',
    'K:C',
    '%%score {RH LH}',
    'V:RH clef=treble',
    'V:LH clef=bass',
    `[V:RH] ${treble ? note : 'z4'} |]`,
    `[V:LH] ${treble ? 'z4' : note} |]`,
  ].join('\n')
}

export function judge(target: number, played: number): 'right' | 'higher' | 'lower' {
  return played === target ? 'right' : played > target ? 'higher' : 'lower'
}
