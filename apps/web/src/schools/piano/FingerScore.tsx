// The score before staff reading (docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md, "Pre-reading
// notation"): each note is its finger number in a coloured circle, black for a black key; the right hand's notes on
// the top row, the left hand's on the bottom row; the words under them. Longer notes are wider. The note to play now is
// ringed.

import type { Exercise, SchoolNote } from './exercise'

/** A colour per finger, 1 (thumb) to 5. */
export const FINGER_COLOURS = ['#f59e0b', '#22c55e', '#38bdf8', '#a78bfa', '#f472b6'] as const

const BLACK = new Set([1, 3, 6, 8, 10])
const BEAT_W = 64
const ROW_H = 70
const LYRIC_H = 26
const PAD = 16
const BARS_PER_LINE = 4

/** Where a note sits: its line, and its x within the line. */
function place(n: SchoolNote, meter: number) {
  const bar = Math.floor(n.start / meter + 1e-6)
  const line = Math.floor(bar / BARS_PER_LINE)
  const x = PAD + (n.start - line * BARS_PER_LINE * meter) * BEAT_W
  return { line, x }
}

export function FingerScore({ exercise, beat }: { exercise: Exercise; beat: number | undefined }) {
  const { meter, bars, notes } = exercise
  const lines = Math.ceil(bars / BARS_PER_LINE)
  const hands = new Set(notes.map((n) => n.hand))
  const rows = hands.size === 2 ? 2 : 1
  const lineH = rows * ROW_H + LYRIC_H + 18
  const width = PAD * 2 + Math.min(bars, BARS_PER_LINE) * meter * BEAT_W
  const height = lines * lineH + 8
  const rowOf = (n: SchoolNote) => (rows === 2 && n.hand === 'left' ? 1 : 0)
  const now = (n: SchoolNote) => beat !== undefined && beat >= n.start - 1e-6 && beat < n.start + n.length - 1e-6

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mx-auto block h-auto w-full max-w-[1100px]" role="img" aria-label={`${exercise.title}: the fingers to play`}>
      {Array.from({ length: lines }, (_, line) => {
        const y0 = line * lineH + 8
        const barsHere = Math.min(BARS_PER_LINE, bars - line * BARS_PER_LINE)
        return (
          <g key={`line-${line}`}>
            {Array.from({ length: barsHere + 1 }, (_, b) => (
              <line key={b} x1={PAD + b * meter * BEAT_W - 6} x2={PAD + b * meter * BEAT_W - 6} y1={y0} y2={y0 + rows * ROW_H} stroke="rgba(255,255,255,0.25)" strokeWidth={2} />
            ))}
            {rows === 2 ? (
              <>
                <text x={2} y={y0 + ROW_H / 2 + 5} fill="rgba(255,255,255,0.45)" fontSize={11}>R</text>
                <text x={2} y={y0 + ROW_H * 1.5 + 5} fill="rgba(255,255,255,0.45)" fontSize={11}>L</text>
              </>
            ) : null}
          </g>
        )
      })}
      {notes.map((n, i) => {
        const { line, x } = place(n, meter)
        const y = line * lineH + 8 + rowOf(n) * ROW_H + ROW_H / 2
        const w = n.length * BEAT_W - 14
        const black = BLACK.has(((n.pitch % 12) + 12) % 12)
        const colour = FINGER_COLOURS[n.finger - 1]
        const ringed = now(n)
        return (
          <g key={i} data-finger={n.finger}>
            <rect x={x} y={y - 24} width={w} height={48} rx={24} fill={black ? '#111' : colour} stroke={ringed ? '#fff' : black ? colour : 'none'} strokeWidth={ringed ? 5 : 3} />
            <text x={x + 24} y={y + 9} textAnchor="middle" fontSize={28} fontWeight={700} fill={black ? colour : '#111'}>
              {n.finger}
            </text>
            {n.syllable !== undefined ? (
              <text x={x + 4} y={line * lineH + 8 + rows * ROW_H + 18} fontSize={15} fill="rgba(255,255,255,0.8)">
                {n.syllable}
              </text>
            ) : null}
          </g>
        )
      })}
    </svg>
  )
}
