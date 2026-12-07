// The piano school's settings on its page: who does the talking, and whether the child's keys sound here.

import { Link } from 'react-router-dom'

import { CASPERAKI_MODE_READY, useSchoolMode, useSoundHere } from './settings'

const CHOICE = 'inline-flex min-h-[44px] items-center gap-2 rounded-[8px] border px-3 text-[14px]'

export function PianoSettings() {
  const [mode, setMode] = useSchoolMode()
  const [sound, setSound] = useSoundHere()
  return (
    <section className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-[12px] border border-line bg-panel/60 px-4 py-3" aria-label="Settings">
      <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Who does the talking">
        <button type="button" role="radio" aria-checked={mode === 'parent'} onClick={() => setMode('parent')} className={`${CHOICE} ${mode === 'parent' ? 'border-white/60 bg-white/10 text-white' : 'border-line text-white/70'}`}>
          Parent reads out
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'casperaki'}
          disabled={!CASPERAKI_MODE_READY}
          onClick={() => setMode('casperaki')}
          className={`${CHOICE} ${mode === 'casperaki' ? 'border-white/60 bg-white/10 text-white' : 'border-line text-white/70'} disabled:cursor-not-allowed disabled:opacity-50`}
        >
          Casperaki speaks{CASPERAKI_MODE_READY ? '' : ' (coming soon)'}
        </button>
      </div>
      <label className="inline-flex min-h-[44px] items-center gap-2 text-[14px] text-white/80">
        <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} className="h-5 w-5" />
        Sound the keyboard here
        <span className="text-white/45">(off for a keyboard with its own speakers)</span>
      </label>
      <Link to="/schools/piano/notes" className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-emerald-300/50 px-4 text-[15px] font-semibold text-emerald-100 hover:bg-emerald-400/10">
        Guess the notes ›
      </Link>
      <p className="w-full text-[13px] text-white/50">
        With a MIDI keyboard plugged in (Chrome or Edge on a computer, Chrome on Android), Casperaki listens and follows along. iPads cannot connect one.
      </p>
    </section>
  )
}
