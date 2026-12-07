import { describe, expect, it } from 'vitest'
import { speakIntro } from '../src/schools/piano/intro'
import { clipFile, VOICE_DIR } from '../src/schools/piano/voiceLines'
import { VOLUME_1 } from '../src/schools/piano/volume1'

const e = VOLUME_1.exercises[10]!
const fakeVoice = () => {
  const said: string[] = []
  let unlocked = 0
  return { said, unlocks: () => unlocked, voice: { unlock: async () => void unlocked++, speak: async (url: string) => (said.push(url), 'ended' as const) } }
}

describe('the item\'s opening line, spoken when Play is pressed (owner: no speaking on page load)', () => {
  it('in Casperaki mode: unlocks the sound (Play is a tap) and says the item\'s line, then the piece plays', async () => {
    const f = fakeVoice()
    await expect(speakIntro(e, 'casperaki', f.voice)).resolves.toBe('spoken')
    expect(f.unlocks()).toBe(1)
    expect(f.said).toEqual([`${VOICE_DIR}${clipFile(e.childLine)}`])
  })
  it('in parent mode: says nothing', async () => {
    const f = fakeVoice()
    await expect(speakIntro(e, 'parent', f.voice)).resolves.toBe('skipped')
    expect(f.said).toEqual([])
  })
})
