// The item's opening line (its childLine), spoken in Casperaki mode when Play is first pressed on the item, before the
// piece plays (owner 2026-12-07: "when I load a page, the speaking should only start when I hit play").

import type { Exercise } from './exercise'
import type { PianoVoice } from '../../audio/pianoVoice'
import type { SchoolMode } from './settings'
import { clipFile, VOICE_DIR } from './voiceLines'

export async function speakIntro(e: Exercise, mode: SchoolMode, voice: Pick<PianoVoice, 'unlock' | 'speak'>): Promise<'spoken' | 'skipped'> {
  if (mode !== 'casperaki') return 'skipped'
  // Play is a tap: the browser now lets the voice sound.
  await voice.unlock()
  const r = await voice.speak(`${VOICE_DIR}${clipFile(e.childLine)}`)
  if (r === 'needs a tap') throw new Error('the browser did not let Casperaki speak (tap the page, then press Play again)')
  return 'spoken'
}
