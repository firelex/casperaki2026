// Casperaki's voice in the piano school (docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md, "The line
// bank"): every sentence it can say is recorded ahead of time with Kokoro (voice af_heart, chosen by the owner
// 2026-12-07) and served as /schools/piano/voice/<hash of the words>.mp3 (MP3: every browser, iPad included). A line with slots ({note}, {finger},
// {hand}) is recorded whole for every note the school's pieces ask for.

import { fnv1a } from '../../audio/fnv1a'
import type { Volume } from './exercise'
import { fill, noteName, type LineBank, type Situation } from './lines'

/** The situations whose lines are told which note is meant (the tutor's slots). */
export const SLOTTED: readonly Situation[] = ['wrongHigher', 'wrongLower', 'wrongHand', 'blackInsteadOfWhite', 'show', 'playIt']

export const VOICE_DIR = '/schools/piano/voice/'

/** The recording of these words. */
export function clipFile(text: string): string {
  return `${fnv1a(text)}.mp3`
}

/** Every sentence Casperaki can say in these volumes, once each. */
export function spokenTexts(volumes: readonly Volume[], bank: LineBank): string[] {
  const out = new Set<string>()
  const slots = new Map<string, Record<string, string>>()
  for (const v of volumes) {
    for (const e of v.exercises) {
      out.add(e.childLine)
      if (e.kind === 'learn') continue
      for (const n of e.notes) {
        const s = { note: noteName(n.pitch), finger: String(n.finger), hand: n.hand }
        slots.set(JSON.stringify(s), s)
      }
    }
  }
  for (const [situation, lines] of Object.entries(bank) as [Situation, readonly string[]][]) {
    for (const line of lines) {
      if (!SLOTTED.includes(situation) || !/\{/u.test(line)) {
        out.add(line)
        continue
      }
      for (const s of slots.values()) out.add(fill(line, s))
    }
  }
  return [...out]
}
