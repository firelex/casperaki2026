// What goes with a piano-school item between its heading and its score
// (docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md, "Pages and display"): its drawing, the note the
// parent reads out, a Learn page's explanation, and a check-up's tasks.

import { useState } from 'react'

import type { Exercise } from './exercise'

export const DRAWINGS = '/schools/piano/drawings/'

export function LessonPanel({ exercise, heard }: { exercise: Exercise; heard?: readonly boolean[] }) {
  const learn = exercise.kind === 'learn'
  // A check-up's ticks: heard from the keyboard, or ticked by the parent.
  const [tapped, setTapped] = useState<readonly boolean[]>(() => (exercise.tasks ?? []).map(() => false))
  const ticks = tapped.map((t, i) => t || heard?.[i] === true)
  return (
    <section className={`flex shrink-0 gap-4 border-b border-line/60 px-4 py-3 ${learn ? 'min-h-0 flex-1 overflow-y-auto' : ''}`} aria-label="Lesson">
      {exercise.drawing ? (
        <img
          src={`${DRAWINGS}${exercise.drawing}`}
          alt=""
          className={`shrink-0 rounded-[10px] bg-white object-contain ${learn ? 'h-[min(40vh,360px)] w-auto' : 'h-[min(20vh,170px)] w-auto'}`}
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
        <p className="rounded-[8px] border border-amber-300/25 bg-amber-300/[0.06] px-3 py-2 text-[14px] leading-snug text-amber-50/90">
          <span className="mr-1.5 font-semibold text-amber-200">For the parent:</span>
          {exercise.parentNote}
        </p>
      </div>
    </section>
  )
}
