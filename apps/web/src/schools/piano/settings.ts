// The piano school's settings, remembered in this browser: who does the talking (the parent reads out, or Casperaki
// speaks), and whether the child's keys sound here (off for a keyboard with its own speakers).

import { useState } from 'react'

export type SchoolMode = 'parent' | 'casperaki'

/** Whether Casperaki mode can be chosen: its voice (Kokoro af_heart, owner's pick 2026-12-07) is recorded. */
export const CASPERAKI_MODE_READY = true

const MODE = 'casperaki.school.mode'
const SOUND = 'casperaki.school.soundHere'

/** A value remembered in this browser, or null. */
export function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    // No storage here (server render in tests, a private window): nothing was remembered.
    return null
  }
}
/** Remembers a value in this browser (where it can). */
export function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Not remembered in this browser (private window, blocked storage): the choice still applies now.
  }
}

/** The mode remembered in this browser (parent until Casperaki is chosen). */
export function readSchoolMode(): SchoolMode {
  return CASPERAKI_MODE_READY && read(MODE) === 'casperaki' ? 'casperaki' : 'parent'
}

export function useSchoolMode(): [SchoolMode, (m: SchoolMode) => void] {
  const [mode, setMode] = useState<SchoolMode>(readSchoolMode)
  return [mode, (m) => { setMode(m); write(MODE, m) }]
}

/** The child's keys are sounded by the browser: on until switched off. */
export function useSoundHere(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState<boolean>(() => read(SOUND) !== 'off')
  return [on, (v) => { setOn(v); write(SOUND, v ? 'on' : 'off') }]
}
