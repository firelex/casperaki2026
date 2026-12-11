import { describe, expect, it } from 'vitest'
import { parseMidi, watchMidi, type MidiStatus } from '../src/midi/midi'
import { noteNumber, PianoVoice, pianoZones } from '../src/audio/pianoVoice'

describe('reading a MIDI keyboard', () => {
  it('reads note-on, note-off and note-on with velocity 0, on any channel, and nothing else', () => {
    expect(parseMidi(new Uint8Array([0x90, 60, 100]), 7)).toEqual({ pitch: 60, velocity: 100, on: true, timeStamp: 7 })
    expect(parseMidi(new Uint8Array([0x93, 62, 40]), 7)).toEqual({ pitch: 62, velocity: 40, on: true, timeStamp: 7 })
    expect(parseMidi(new Uint8Array([0x80, 60, 0]), 7)).toEqual({ pitch: 60, velocity: 0, on: false, timeStamp: 7 })
    expect(parseMidi(new Uint8Array([0x90, 60, 0]), 7)).toEqual({ pitch: 60, velocity: 0, on: false, timeStamp: 7 })
    expect(parseMidi(new Uint8Array([0xb0, 64, 127]), 7)).toBeUndefined()
    expect(parseMidi(new Uint8Array([0xf8]), 7)).toBeUndefined()
  })

  it('keeps the time of the MIDI event, so recorded notes can be lined up with the beat', () => {
    expect(parseMidi(new Uint8Array([0x90, 60, 100]), 1234.5)!.timeStamp).toBe(1234.5)
    expect(parseMidi(new Uint8Array([0x80, 60, 0]), 99)!.timeStamp).toBe(99)
  })

  it('no requestMIDIAccess: the browser cannot hear a keyboard', async () => {
    const seen: MidiStatus[] = []
    await watchMidi({}, () => {}, (s) => seen.push(s))
    expect(seen.at(-1)).toEqual({ state: 'unsupported' })
  })

  it('a refused request is reported', async () => {
    const seen: MidiStatus[] = []
    await watchMidi({ requestMIDIAccess: () => Promise.reject(new Error('denied')) }, () => {}, (s) => seen.push(s))
    expect(seen.at(-1)).toEqual({ state: 'refused', why: 'denied' })
  })

  it('connects to a keyboard, passes its notes on, and notices when it is unplugged (device removed)', async () => {
    const input = { id: 'k1', name: 'Little Keys', state: 'connected', onmidimessage: null as null | ((e: { data: Uint8Array; timeStamp: number }) => void) }
    const inputs = new Map([['k1', input]])
    const access = { inputs, onstatechange: null as null | (() => void) }
    const seen: MidiStatus[] = []
    const notes: unknown[] = []
    const stop = await watchMidi({ requestMIDIAccess: () => Promise.resolve(access) }, (n) => notes.push(n), (s) => seen.push(s))
    expect(seen.at(-1)).toEqual({ state: 'connected', name: 'Little Keys' })
    input.onmidimessage!({ data: new Uint8Array([0x90, 64, 90]), timeStamp: 55.5 })
    expect(notes).toEqual([{ pitch: 64, velocity: 90, on: true, timeStamp: 55.5 }])
    inputs.delete('k1')
    access.onstatechange!()
    expect(seen.at(-1)).toEqual({ state: 'none' })
    stop()
    expect(access.onstatechange).toBeNull()
  })
})

describe('the piano sampler', () => {
  it('reads the instruments\' note names, lower case as the engine writes them', () => {
    expect(['c2', 'a#2', 'c#3', 'C4', 'F#3', 'Bb2'].map(noteNumber)).toEqual([36, 46, 49, 60, 54, 46])
    expect(() => noteNumber('h4')).toThrow(/not a note name/)
  })
  it('maps each long-note sample of the piano to its key and URL, and finds the nearest for any key', () => {
    const inst = { name: 'Piano', type: 'keys', samples: [{ id: 3, note: 'C4', type: 'longNote' }, { id: 4, note: 'E4', type: 'longNote' }, { id: 5, note: 'C4', type: 'shortNote' }] }
    const zones = pianoZones([JSON.stringify(inst)], [
      { key: '3', kind: 'tonal', url: '/s/3.ogg' },
      { key: '4', kind: 'tonal', url: '/s/4.ogg' },
      { key: '5', kind: 'tonal', url: '/s/5.ogg' },
    ])
    expect(zones.list).toEqual([{ root: 60, url: '/s/3.ogg' }, { root: 64, url: '/s/4.ogg' }])
    expect(zones.nearest(61)).toEqual({ root: 60, url: '/s/3.ogg' })
    expect(zones.nearest(63)).toEqual({ root: 64, url: '/s/4.ogg' })
  })
  it('throws when the song has no piano samples', () => {
    expect(() => pianoZones([JSON.stringify({ name: 'Drums', type: 'drums', samples: [] })], [])).toThrow(/piano/)
  })
})

describe('the piano voice', () => {
  // A stand-in AudioContext: records the sources started and stopped.
  function fakeContext(state: 'suspended' | 'running') {
    const started: number[] = []
    const stopped: number[] = []
    const ctx = {
      state,
      currentTime: 0,
      destination: {},
      resume: async () => { ctx.state = 'running' },
      decodeAudioData: async () => ({}),
      createBufferSource: () => {
        const src = { buffer: null, onended: null as null | (() => void), playbackRate: { value: 1 }, connect: (g: unknown) => g, start: () => started.push(1), stop: () => { stopped.push(1); src.onended?.() } }
        return src
      },
      createGain: () => ({ gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect: (d: unknown) => d }),
    }
    return { ctx, started, stopped }
  }
  const payload = {
    insts: [JSON.stringify({ name: 'Piano', type: 'keys', samples: [{ id: 1, note: 'C4', type: 'longNote' }] })],
    samples: [{ key: '1', kind: 'tonal', url: '/s/1.ogg' }],
  }
  const loadWith = async (state: 'suspended' | 'running') => {
    const f = fakeContext(state)
    const v = new PianoVoice(() => f.ctx as unknown as AudioContext, async () => new ArrayBuffer(1))
    await v.load(payload as never, new AbortController().signal)
    return { v, ...f }
  }

  it('sounds nothing while the browser has not let it play yet, and says it needs a tap', async () => {
    const { v, started } = await loadWith('suspended')
    expect(v.needsTap).toBe(true)
    v.noteOn(60, 100)
    expect(started).toHaveLength(0)
    await v.unlock()
    expect(v.needsTap).toBe(false)
    v.noteOn(60, 100)
    expect(started).toHaveLength(1)
  })

  it('speaks a recorded line, stopping the one before it, and says when it ends', async () => {
    const { v, started, stopped } = await loadWith('running')
    const first = v.speak('/voice/a.mp3')
    await new Promise((r) => setTimeout(r, 0))
    void v.speak('/voice/b.mp3')
    await new Promise((r) => setTimeout(r, 0))
    expect(started).toHaveLength(2)
    expect(stopped).toHaveLength(1)
    await expect(first).resolves.toBe('stopped')
  })

  it('does not speak before the page is tapped', async () => {
    const { v, started } = await loadWith('suspended')
    await expect(v.speak('/voice/a.mp3')).resolves.toBe('needs a tap')
    expect(started).toHaveLength(0)
  })

  it('stops every sounding key at once (the keyboard unplugged)', async () => {
    const { v, stopped } = await loadWith('running')
    v.noteOn(60, 100)
    v.noteOn(64, 100)
    v.allOff()
    expect(stopped).toHaveLength(2)
  })
})
