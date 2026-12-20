// The piano heard in the browser the moment a key is pressed: the child's own keys (a MIDI keyboard may have no
// speakers) and the tutor's "Listen, this is G". The live player cannot sound single notes as they come, so this is a
// small sampler built from the same concert grand: the long-note samples of a piano exercise's playback payload, each
// played at its own key or pitched to the keys between.

import type { PlaybackPayload, PlaybackSample } from '../api/playback'

export interface Zone {
  readonly root: number
  readonly url: string
}

const STEPS: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/** "C4" = 60, "F#3" = 54, "Bb2" = 46; the engine writes them lower case ("a#2"). */
export function noteNumber(note: string): number {
  const m = /^([A-Ga-g])([#b]?)(-?\d)$/u.exec(note)
  if (!m) throw new Error(`noteNumber: "${note}" is not a note name`)
  return (Number(m[3]) + 1) * 12 + STEPS[m[1]!.toUpperCase()]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0)
}

/** The piano's long-note samples by key, from a payload's instruments and samples. */
export function pianoZones(insts: readonly string[], samples: readonly PlaybackSample[]): { list: Zone[]; nearest(pitch: number): Zone } {
  const urlOf = new Map(samples.map((s) => [s.key, s.url]))
  const list: Zone[] = []
  for (const text of insts) {
    const inst = JSON.parse(text) as { type?: string; samples?: { id: number; note?: string; type?: string }[] }
    if (inst.type === 'drums' || !Array.isArray(inst.samples)) continue
    for (const s of inst.samples) {
      if (s.type !== 'longNote' || typeof s.note !== 'string') continue
      const url = urlOf.get(String(s.id))
      if (url === undefined) throw new Error(`pianoZones: sample ${s.id} (${s.note}) has no URL in the payload`)
      list.push({ root: noteNumber(s.note), url })
    }
  }
  if (list.length === 0) throw new Error('pianoZones: the song has no piano samples')
  list.sort((a, b) => a.root - b.root)
  return {
    list,
    nearest: (pitch) => list.reduce((best, z) => (Math.abs(z.root - pitch) < Math.abs(best.root - pitch) ? z : best)),
  }
}

/** A released key fades this fast (owner: less sustain). */
const RELEASE_SEC = 0.12

/** Sounds piano keys at once. `load` first (from a piano exercise's payload). Browsers let a page make sound only after
 *  the person has touched it: until then (`needsTap`) keys are not sounded (the page asks for a tap) rather than queued
 *  to burst out together later; `unlock` on the first tap or key press. */
export class PianoVoice {
  private ctx: AudioContext | undefined
  private zones: ReturnType<typeof pianoZones> | undefined
  private readonly buffers = new Map<string, AudioBuffer>()
  private readonly sounding = new Map<number, { src: AudioBufferSourceNode; gain: GainNode }>()
  private readonly clips = new Map<string, AudioBuffer>()
  /** Stops the line being spoken. */
  private stopSpeaking: (() => void) | undefined

  constructor(
    private readonly makeContext: () => AudioContext = () => new AudioContext(),
    private readonly fetchBytes: (url: string, signal: AbortSignal) => Promise<ArrayBuffer> = async (url, signal) => {
      const res = await fetch(url, { signal })
      if (!res.ok) throw new Error(`PianoVoice: ${url} answered ${res.status}`)
      return res.arrayBuffer()
    },
  ) {}

  get loaded(): boolean {
    return this.zones !== undefined
  }

  /** Loaded, but the browser does not let it sound until the person taps the page. */
  get needsTap(): boolean {
    return this.ctx !== undefined && this.ctx.state !== 'running'
  }

  /** The audio context, made on first use (it starts suspended until the person taps the page). */
  private context(): AudioContext {
    this.ctx ??= this.makeContext()
    return this.ctx
  }

  async load(payload: Pick<PlaybackPayload, 'insts' | 'samples'>, signal: AbortSignal): Promise<void> {
    const zones = pianoZones(payload.insts, payload.samples)
    const ctx = this.context()
    await Promise.all(
      zones.list.map(async (z) => {
        if (this.buffers.has(z.url)) return
        this.buffers.set(z.url, await ctx.decodeAudioData(await this.fetchBytes(z.url, signal)))
      }),
    )
    this.zones = zones
  }

  /** Lets it sound (called on a tap or key press on the page). */
  async unlock(): Promise<void> {
    const ctx = this.context()
    if (ctx.state !== 'running') await ctx.resume()
  }

  /** Casperaki says a recorded line (stopping the one it was saying). Resolves when it has been said, was cut off by
   *  the next line, or could not start because the page has not been tapped yet. */
  async speak(url: string): Promise<'ended' | 'stopped' | 'needs a tap'> {
    const ctx = this.context()
    if (ctx.state !== 'running') return 'needs a tap'
    let buffer = this.clips.get(url)
    if (!buffer) {
      buffer = await ctx.decodeAudioData(await this.fetchBytes(url, new AbortController().signal))
      this.clips.set(url, buffer)
    }
    this.stopSpeaking?.()
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.connect(ctx.destination)
    let cut = false
    const said = new Promise<'ended' | 'stopped'>((resolve) => {
      src.onended = () => resolve(cut ? 'stopped' : 'ended')
    })
    this.stopSpeaking = () => {
      cut = true
      src.stop()
    }
    src.start()
    return said
  }

  /** Stops whatever Casperaki is saying. */
  hush(): void {
    this.stopSpeaking?.()
    this.stopSpeaking = undefined
  }

  noteOn(pitch: number, velocity: number): void {
    if (!this.zones || !this.ctx) throw new Error('PianoVoice: noteOn before the piano was loaded')
    if (this.needsTap) return
    const ctx = this.ctx
    this.noteOff(pitch)
    const zone = this.zones.nearest(pitch)
    const src = ctx.createBufferSource()
    src.buffer = this.buffers.get(zone.url)!
    src.playbackRate.value = 2 ** ((pitch - zone.root) / 12)
    const gain = ctx.createGain()
    gain.gain.value = 0.25 + 0.75 * (velocity / 127)
    src.connect(gain).connect(ctx.destination)
    src.start()
    this.sounding.set(pitch, { src, gain })
  }

  noteOff(pitch: number): void {
    const v = this.sounding.get(pitch)
    if (!v || !this.ctx) return
    this.sounding.delete(pitch)
    const t = this.ctx.currentTime
    v.gain.gain.setValueAtTime(v.gain.gain.value, t)
    v.gain.gain.linearRampToValueAtTime(0, t + RELEASE_SEC)
    v.src.stop(t + RELEASE_SEC + 0.02)
  }

  /** Every sounding key released (the keyboard unplugged, the page left). */
  allOff(): void {
    for (const pitch of [...this.sounding.keys()]) this.noteOff(pitch)
  }

  /** The audio clock now (seconds), for `schedule`. */
  get now(): number {
    if (!this.ctx) throw new Error('PianoVoice: the clock was read before the piano was loaded')
    return this.ctx.currentTime
  }

  /** A whole piece's notes laid on the audio clock at once (a piece played back): each struck at `at`, released after
   *  `length` seconds. Returns the function that silences them all. Nothing is laid down before the page is tapped. */
  schedule(notes: readonly { pitch: number; velocity: number; at: number; length: number }[]): () => void {
    if (!this.zones || !this.ctx) throw new Error('PianoVoice: schedule before the piano was loaded')
    if (this.needsTap) throw new Error('PianoVoice: schedule before the page was tapped')
    const ctx = this.ctx
    const zones = this.zones
    const sources = notes.map((n) => {
      const zone = zones.nearest(n.pitch)
      const src = ctx.createBufferSource()
      src.buffer = this.buffers.get(zone.url)!
      src.playbackRate.value = 2 ** ((n.pitch - zone.root) / 12)
      const gain = ctx.createGain()
      const level = 0.25 + 0.75 * (n.velocity / 127)
      gain.gain.setValueAtTime(level, n.at)
      gain.gain.setValueAtTime(level, n.at + n.length)
      gain.gain.linearRampToValueAtTime(0, n.at + n.length + RELEASE_SEC)
      src.connect(gain).connect(ctx.destination)
      src.start(n.at)
      src.stop(n.at + n.length + RELEASE_SEC + 0.02)
      return { src, gain }
    })
    return () => {
      const t = ctx.currentTime
      for (const { src, gain } of sources) {
        gain.gain.cancelScheduledValues(t)
        gain.gain.setValueAtTime(gain.gain.value, t)
        gain.gain.linearRampToValueAtTime(0, t + RELEASE_SEC)
        src.stop(t + RELEASE_SEC + 0.02)
      }
    }
  }

  /** A key played for the child: struck, held `seconds`, released. Returns the function that cancels it. */
  play(pitch: number, seconds = 0.8): () => void {
    this.noteOn(pitch, 90)
    const id = setTimeout(() => this.noteOff(pitch), seconds * 1000)
    return () => {
      clearTimeout(id)
      this.noteOff(pitch)
    }
  }
}

export const pianoVoice = new PianoVoice()
