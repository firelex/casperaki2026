// What goes with a piano-school item between its heading and its score
// (docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md, "Pages and display"): its drawing, the note the
// parent reads out, a Learn page's explanation, and a check-up's tasks.

import { useEffect, useState } from 'react'

import type { Exercise } from './exercise'
import { pianoVoice } from './pianoVoice'
import { useSchoolMode } from './settings'
import { clipFile, VOICE_DIR } from './voiceLines'

export const DRAWINGS = '/schools/piano/drawings/'

export function LessonPanel({ exercise, heard }: { exercise: Exercise; heard?: readonly boolean[] }) {
  const learn = exercise.kind === 'learn'
  // A check-up's ticks: heard from the keyboard, or ticked by the parent.
  const [tapped, setTapped] = useState<readonly boolean[]>(() => (exercise.tasks ?? []).map(() => false))
  const ticks = tapped.map((t, i) => t || heard?.[i] === true)
  // Casperaki mode: the item's line for the child, spoken as it opens (once the page has been tapped: browsers allow
  // sound only then) and again on the button.
  const [mode] = useSchoolMode()
  const [speech, setSpeech] = useState<'idle' | 'needs a tap' | string>('idle')
  const speak = async () => {
    try {
      await pianoVoice.unlock()
      const r = await pianoVoice.speak(`${VOICE_DIR}${clipFile(exercise.childLine)}`)
      setSpeech(r === 'needs a tap' ? r : 'idle')
    } catch (err) {
      setSpeech(`Casperaki could not say it: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  useEffect(() => {
    if (mode !== 'casperaki') return
    void pianoVoice
      .speak(`${VOICE_DIR}${clipFile(exercise.childLine)}`)
      .then((r) => setSpeech(r === 'needs a tap' ? r : 'idle'))
      .catch((err: unknown) => setSpeech(`Casperaki could not say it: ${err instanceof Error ? err.message : String(err)}`))
    return () => pianoVoice.hush()
  }, [mode, exercise.childLine])
  return (
    <section className={`flex shrink-0 gap-4 border-b border-line/60 px-4 py-3 ${learn ? 'min-h-0 flex-1 overflow-y-auto' : ''}`} aria-label="Lesson">
      {exercise.drawing ? (
        <img
          src={`${DRAWINGS}${exercise.drawing}`}
          alt=""
          className={`shrink-0 rounded-[10px] bg-white object-contain ${learn ? 'h-[min(40vh,360px)] w-auto' : 'h-[min(13vh,120px)] w-auto'}`}
        />
      ) : null}
      <div className="flex min-w-0 max-w-[70ch] flex-col gap-2">
        {learn && exercise.paragraphs ? (
          <div className="flex flex-col gap-2 text-[17px] leading-relaxed text-white/90">
            {exercise.paragraphs.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
        ) : null}
        {exercise.tasks ? (
          <ol className="flex flex-col gap-1.5 text-[16px]">
            {exercise.tasks.map((t, i) => (
              <li key={t.say} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTapped((was) => was.map((x, j) => (j === i ? !x : x)))}
                  aria-label={ticks[i] ? `Task ${i + 1} done: untick` : `Tick task ${i + 1}`}
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-[15px] ${ticks[i] ? 'border-emerald-400 bg-emerald-400/25 text-emerald-200' : 'border-white/30 text-white/50'}`}
                >
                  {ticks[i] ? '✓' : i + 1}
                </button>
                {t.say}
              </li>
            ))}
          </ol>
        ) : null}
        {mode === 'casperaki' ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="rounded-[12px] bg-sky-400/15 px-3 py-2 text-[18px] font-medium text-sky-50">{exercise.childLine}</p>
            <button type="button" onClick={() => void speak()} className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-sky-300/50 px-4 text-[15px] text-sky-100 hover:bg-sky-400/10">
              <span aria-hidden="true">🔊</span>
              {speech === 'needs a tap' ? 'Tap to hear Casperaki' : 'Hear it again'}
            </button>
            {speech !== 'idle' && speech !== 'needs a tap' ? (
              <span className="text-[14px] text-err" role="alert">
                {speech}
              </span>
            ) : null}
          </div>
        ) : null}
        <p className="rounded-[8px] border border-amber-300/25 bg-amber-300/[0.06] px-3 py-2 text-[14px] leading-snug text-amber-50/90">
          <span className="mr-1.5 font-semibold text-amber-200">For the parent:</span>
          {exercise.parentNote}
        </p>
      </div>
    </section>
  )
}
