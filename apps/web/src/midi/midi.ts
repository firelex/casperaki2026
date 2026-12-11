// A MIDI keyboard plugged into the computer or tablet (Web MIDI: Chrome and Edge on computers, Chrome on Android; not
// Safari, so not iPad). Casperaki listens to it to follow the child (docs/superpowers/specs/2026-12-07-piano-school-
// beyer-design.md, "Listening and tutoring").

import { useEffect, useRef, useState } from 'react'

export interface MidiNote {
  readonly pitch: number
  readonly velocity: number
  readonly on: boolean
  /** The Web MIDI event's time (performance.now() milliseconds), to line recorded notes up with the beat. */
  readonly timeStamp: number
}

export type MidiStatus =
  | { state: 'unsupported' }
  | { state: 'asking' }
  | { state: 'refused'; why: string }
  | { state: 'none' }
  | { state: 'connected'; name: string }

/** A note-on or note-off on any channel (a note-on with velocity 0 is a note-off); anything else is not a note. */
export function parseMidi(data: Uint8Array, timeStamp: number): MidiNote | undefined {
  if (data.length < 3) return undefined
  const kind = data[0]! & 0xf0
  const pitch = data[1]!
  const velocity = data[2]!
  if (kind === 0x90) return velocity > 0 ? { pitch, velocity, on: true, timeStamp } : { pitch, velocity: 0, on: false, timeStamp }
  if (kind === 0x80) return { pitch, velocity: 0, on: false, timeStamp }
  return undefined
}

// The parts of the Web MIDI API used here (a fake one stands in for tests).
interface InputLike {
  readonly name?: string | null
  readonly state?: string
  onmidimessage: null | ((e: { data: Uint8Array; timeStamp: number }) => void)
}
interface AccessLike {
  readonly inputs: { values(): Iterable<InputLike> }
  onstatechange: null | (() => void)
}
interface NavigatorLike {
  requestMIDIAccess?: () => Promise<AccessLike>
}

/** Listens to every connected keyboard; reports the status as it changes. Returns the function that stops listening. */
export async function watchMidi(nav: NavigatorLike, onNote: (n: MidiNote) => void, onStatus: (s: MidiStatus) => void): Promise<() => void> {
  if (typeof nav.requestMIDIAccess !== 'function') {
    onStatus({ state: 'unsupported' })
    return () => {}
  }
  onStatus({ state: 'asking' })
  let access: AccessLike
  try {
    access = await nav.requestMIDIAccess()
  } catch (err) {
    onStatus({ state: 'refused', why: err instanceof Error ? err.message : String(err) })
    return () => {}
  }
  let wired: InputLike[] = []
  const wire = () => {
    for (const i of wired) i.onmidimessage = null
    wired = [...access.inputs.values()].filter((i) => i.state === undefined || i.state === 'connected')
    for (const i of wired) {
      i.onmidimessage = (e) => {
        const n = parseMidi(e.data, e.timeStamp)
        if (n) onNote(n)
      }
    }
    const first = wired[0]
    onStatus(first ? { state: 'connected', name: first.name || 'MIDI keyboard' } : { state: 'none' })
  }
  wire()
  access.onstatechange = wire
  return () => {
    for (const i of wired) i.onmidimessage = null
    access.onstatechange = null
  }
}

/** The keyboard's status, and its notes passed to `onNote` (the latest callback is used). */
export function useMidiKeyboard(onNote: (n: MidiNote) => void): MidiStatus {
  const [status, setStatus] = useState<MidiStatus>({ state: 'asking' })
  const latest = useRef(onNote)
  latest.current = onNote
  useEffect(() => {
    let stop: (() => void) | undefined
    let gone = false
    void watchMidi(navigator as unknown as NavigatorLike, (n) => latest.current(n), (s) => {
      if (!gone) setStatus(s)
    }).then((s) => {
      if (gone) s()
      else stop = s
    })
    return () => {
      gone = true
      stop?.()
    }
  }, [])
  return status
}
