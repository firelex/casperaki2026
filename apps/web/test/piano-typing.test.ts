import { describe, expect, it } from 'vitest'
import { TYPING_KEYS, typedPitch } from '../src/schools/piano/typing'
import { VOLUME_1 } from '../src/schools/piano/volume1'

describe('playing on the computer keyboard', () => {
  it('puts the white keys F to G round middle C on the home row, middle C on G', () => {
    expect(['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL'].map(typedPitch)).toEqual([53, 55, 57, 59, 60, 62, 64, 65, 67])
  })
  it('puts the black keys on the row above, where they sit between the white ones', () => {
    expect(['KeyW', 'KeyE', 'KeyR', 'KeyY', 'KeyU', 'KeyO', 'KeyP', 'BracketLeft'].map(typedPitch)).toEqual([54, 56, 58, 61, 63, 66, 68, 70])
  })
  it('ignores other keys', () => {
    expect(typedPitch('Escape')).toBeUndefined()
    expect(typedPitch('KeyQ')).toBeUndefined()
  })
  it('reaches every key volume 1 asks for', () => {
    const typed = new Set(Object.values(TYPING_KEYS))
    for (const e of VOLUME_1.exercises) for (const n of e.notes) expect(typed.has(n.pitch), `item ${e.number} pitch ${n.pitch}`).toBe(true)
  })
})
