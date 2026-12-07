import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BANK, SITUATIONS } from '../src/schools/piano/lines'
import { clipFile, SLOTTED, spokenTexts } from '../src/schools/piano/voiceLines'
import { PIANO_SCHOOL } from '../src/schools/piano/volumes'

describe('what Casperaki says out loud', () => {
  const texts = spokenTexts(PIANO_SCHOOL, BANK)

  it('includes every child line and every tutor line, with no slot left unfilled', () => {
    for (const e of PIANO_SCHOOL[0]!.exercises) expect(texts).toContain(e.childLine)
    expect(texts).toContain(BANK.goodStart[0])
    expect(texts).toContain('Try finger 2 on your right hand.')
    // the Learn pages' try-it notes count too (item 1: the right little finger on G)
    expect(texts).toContain('Try finger 5 on your right hand.')
    expect(texts.some((t) => /[{}]/u.test(t))).toBe(false)
    expect(new Set(texts).size).toBe(texts.length)
  })

  it('has slots only in the lines that are told which note (wrong notes, show, play it)', () => {
    for (const s of SITUATIONS) {
      if (SLOTTED.includes(s)) continue
      for (const line of BANK[s]) expect(line, `${s}: ${line}`).not.toMatch(/\{/u)
    }
  })

  it('names each recording by its words', () => {
    expect(clipFile('Lovely start!')).toMatch(/^[0-9a-f]+\.mp3$/u)
    expect(clipFile('Lovely start!')).toBe(clipFile('Lovely start!'))
    expect(clipFile('Lovely start!')).not.toBe(clipFile('Lovely start.'))
  })

  it('has a recording for every line', () => {
    const missing = texts.filter((t) => !existsSync(new URL(`../public/schools/piano/voice/${clipFile(t)}`, import.meta.url)))
    expect(missing).toEqual([])
  })
})
