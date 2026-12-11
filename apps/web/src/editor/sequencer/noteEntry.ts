// Pure note-entry functions for the lead vocal's detail view (MIDI keyboard step entry and
// recording). No side effects: the editor calls these and stores what they return.
// All beats count from the section start; a grid step is 4 / grid beats (grid = notes per bar).

export type Note = { start: number; duration: number; midi: number }
export type Grid = 4 | 8 | 16 | 32
export type TakeEvent = { beat: number; midi: number; on: boolean }

// Beats are floats; this absorbs rounding noise when comparing them.
const EPS = 1e-9

export function gridStep(grid: Grid): number {
  return 4 / grid
}

export function snapBeat(beat: number, grid: Grid, exact: boolean, sectionBeats: number): number {
  const snapped = exact ? beat : Math.round(beat / gridStep(grid)) * gridStep(grid)
  return Math.min(sectionBeats, Math.max(0, snapped))
}

const byStart = (a: Note, b: Note) => a.start - b.start || a.midi - b.midi

export function stepInsert(
  notes: readonly Note[],
  cursor: number,
  pitches: readonly number[],
  grid: Grid,
  sectionBeats: number,
): { notes: Note[]; cursor: number } {
  if (pitches.length === 0) throw new Error('stepInsert: no pitch was given')
  const step = gridStep(grid)
  const midi = Math.max(...pitches)
  const duration = Math.min(step, sectionBeats - cursor)
  if (duration <= EPS) throw new Error(`stepInsert: the cursor (${cursor}) is at the end of the section (${sectionBeats} beats)`)
  const kept: Note[] = []
  for (const n of notes) {
    const end = n.start + n.duration
    if (Math.abs(n.start - cursor) < EPS) continue // a note starting at the cursor is replaced
    if (n.start < cursor && end > cursor + EPS) kept.push({ ...n, duration: cursor - n.start }) // cut the one sounding through
    else kept.push({ ...n })
  }
  kept.push({ start: cursor, duration, midi })
  return { notes: kept.sort(byStart), cursor: Math.min(sectionBeats, cursor + step) }
}

export function stepBackspace(notes: readonly Note[], cursor: number, grid: Grid): { notes: Note[]; cursor: number } {
  if (cursor <= EPS) return { notes: notes.map((n) => ({ ...n })), cursor }
  const target = Math.max(0, cursor - gridStep(grid))
  return { notes: notes.filter((n) => Math.abs(n.start - target) >= EPS).map((n) => ({ ...n })), cursor: target }
}

export function takeNotes(events: readonly TakeEvent[], grid: Grid, sectionBeats: number): Note[] {
  const step = gridStep(grid)
  const open = new Map<number, number>() // midi -> start beat (raw)
  const raw: { start: number; end: number; midi: number }[] = []
  for (const e of events) {
    if (e.on) {
      if (!open.has(e.midi)) open.set(e.midi, e.beat)
    } else {
      const s = open.get(e.midi)
      if (s === undefined) continue
      open.delete(e.midi)
      raw.push({ start: s, end: e.beat, midi: e.midi })
    }
  }
  // Notes still open when the take ends are dropped (no off event, so no length).
  const notes: Note[] = []
  for (const r of raw) {
    const start = snapBeat(r.start, grid, false, sectionBeats)
    if (start >= sectionBeats - EPS) continue
    const length = Math.max(step, Math.round((r.end - r.start) / step) * step)
    notes.push({ start, duration: Math.min(length, sectionBeats - start), midi: r.midi })
  }
  notes.sort(byStart)
  // One voice: an earlier note ends where the next one starts.
  for (let i = 0; i < notes.length - 1; i++) {
    const a = notes[i]!
    const next = notes[i + 1]!
    if (a.start + a.duration > next.start + EPS) a.duration = next.start - a.start
  }
  return notes.filter((n) => n.duration > EPS)
}

export function applyTake(
  old: readonly Note[],
  take: readonly Note[],
  range: { start: number; end: number },
  overdub: boolean,
): Note[] {
  const out: Note[] = []
  for (const n of old) {
    const end = n.start + n.duration
    if (overdub) {
      // Only what a take note overlaps goes: removed if it starts inside, cut if it starts before.
      const hit = take
        .filter((t) => t.start < end - EPS && t.start + t.duration > n.start + EPS)
        .sort((a, b) => a.start - b.start)[0]
      if (!hit) out.push({ ...n })
      else if (n.start < hit.start - EPS) out.push({ ...n, duration: hit.start - n.start })
    } else if (n.start >= range.start - EPS && n.start < range.end - EPS) {
      continue
    } else if (n.start < range.start - EPS && end > range.start + EPS) {
      out.push({ ...n, duration: range.start - n.start })
    } else {
      out.push({ ...n })
    }
  }
  const merged = [...out, ...take.map((t) => ({ ...t }))].sort(byStart)
  // One voice: a kept note running into the next one is cut where the next starts.
  for (let i = 0; i < merged.length - 1; i++) {
    const a = merged[i]!
    const next = merged[i + 1]!
    if (a.start + a.duration > next.start + EPS) a.duration = next.start - a.start
  }
  return merged.filter((n) => n.duration > EPS)
}

export function loopTakeEvents(events: readonly TakeEvent[], range: { start: number; end: number }): TakeEvent[] {
  const length = range.end - range.start
  if (length <= 0) throw new Error(`loopTakeEvents: the range ${range.start}-${range.end} is empty`)
  if (events.length === 0) return []
  // Events carry the beat in the section, running on past range.end for every pass of the loop.
  const last = events[events.length - 1]!.beat
  const fullPasses = Math.floor((last - range.start + EPS) / length)
  if (fullPasses < 1) return events.map((e) => ({ ...e }))
  const from = range.start + (fullPasses - 1) * length
  const to = from + length
  return events
    .filter((e) => e.beat >= from - EPS && e.beat < to - EPS)
    .map((e) => ({ ...e, beat: e.beat - (fullPasses - 1) * length }))
}

const KEY_PATTERN = /^([A-Ga-g])([#b]?)(?: ?(m|M|min|maj|minor|major))?$/u
const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

// Reads the key as song.key writes it: "C", "Am", "F#m", and also spelled out ("A minor").
function parseSongKey(key: string): { tonic: number; minor: boolean } {
  const m = KEY_PATTERN.exec(key.trim())
  if (!m) throw new Error(`scaleSnap: cannot read the song key "${key}" (expected e.g. "C", "Am", "F#m" or "A minor")`)
  let tonic = LETTER_PC[m[1]!.toUpperCase()]!
  if (m[2] === '#') tonic += 1
  else if (m[2] === 'b') tonic += 11
  const mode = m[3] ?? ''
  const minor = mode === 'm' || mode.toLowerCase() === 'min' || mode.toLowerCase() === 'minor'
  return { tonic: tonic % 12, minor }
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11]
const MINOR = [0, 2, 3, 5, 7, 8, 10]

export function scaleSnap(midi: number, key: string): number {
  const { tonic, minor } = parseSongKey(key)
  const pcs = (minor ? MINOR : MAJOR).map((i) => (tonic + i) % 12)
  for (let d = 0; d <= 6; d++) {
    // Equal distance: the upper note wins.
    if (pcs.includes((((midi + d) % 12) + 12) % 12)) return midi + d
    if (pcs.includes((((midi - d) % 12) + 12) % 12)) return midi - d
  }
  throw new Error(`scaleSnap: no scale note near ${midi} in "${key}"`)
}

const sameLead = (a: readonly Note[], b: readonly Note[]) =>
  a.length === b.length && a.every((n, i) => n.start === b[i]!.start && n.duration === b[i]!.duration && n.midi === b[i]!.midi)

// Sections of the same type as the shown one: those with an identical lead change together;
// the others are named so the editor can say it left them alone.
export function matchingSections(
  sections: readonly { name: string; type: string; lead: readonly Note[]; beats: number }[],
  shown: string,
): { same: string[]; differ: string[] } {
  const me = sections.find((s) => s.name === shown)
  if (!me) throw new Error(`matchingSections: no section named "${shown}"`)
  const same: string[] = []
  const differ: string[] = []
  for (const s of sections) {
    if (s.name === shown || s.type !== me.type) continue
    ;(s.beats === me.beats && sameLead(s.lead, me.lead) ? same : differ).push(s.name)
  }
  return { same, differ }
}

export function droppedSyllables(syllables: number, notes: number): number {
  return Math.max(0, syllables - notes)
}
