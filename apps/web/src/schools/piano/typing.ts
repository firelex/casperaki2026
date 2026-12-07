// Playing the piano school without a MIDI keyboard: the computer's keys (by their place on the keyboard, so the same on
// QWERTY and QWERTZ): the home row is the white keys from F below middle C to the G above it, middle C on G; the row
// above has the black keys, each over the gap it sits in.

export const TYPING_KEYS: Readonly<Record<string, number>> = {
  KeyA: 53, // F3
  KeyW: 54, // F#3
  KeyS: 55, // G3
  KeyE: 56, // G#3
  KeyD: 57, // A3
  KeyR: 58, // A#3
  KeyF: 59, // B3
  KeyG: 60, // C4, middle C
  KeyY: 61, // C#4
  KeyH: 62, // D4
  KeyU: 63, // D#4
  KeyJ: 64, // E4
  KeyK: 65, // F4
  KeyO: 66, // F#4
  KeyL: 67, // G4
  KeyP: 68, // G#4
  Semicolon: 69, // A4
  BracketLeft: 70, // A#4
}

/** The piano key a computer key plays (by `KeyboardEvent.code`), or undefined. */
export function typedPitch(code: string): number | undefined {
  return TYPING_KEYS[code]
}

/** The letter printed on each piano key's computer key, as on a US keyboard (QWERTZ keyboards swap Y and Z). */
export function typingLabels(): Map<number, string> {
  const label = (code: string) => (code.startsWith('Key') ? code.slice(3) : code === 'Semicolon' ? ';' : '[')
  return new Map(Object.entries(TYPING_KEYS).map(([code, pitch]) => [pitch, label(code)]))
}
