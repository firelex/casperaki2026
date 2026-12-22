// Guess the notes (owner 2026-12-07): a note is shown on the staff; the child plays its key on a MIDI keyboard, the
// computer keys or the screen; Casperaki says whether it was right, and the next note comes. The lowest and highest
// key asked are set on sliders (remembered in this browser).

import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { Keyboard } from '../../editor/sequencer/LearnView'
import { Score } from '../../editor/sequencer/Score'
import { FOUR_FOUR } from '@casperaki/song-schema/time-signature'
import { SchoolHeader } from '../../layout/SchoolHeader'
import { BANK, LinePicker, SITUATIONS, type Situation } from './lines'
import { useMidiKeyboard } from '../../midi/midi'
import { DEFAULT_GUESS, guessAbc, judge, keyName, pickNote, SLIDER_HIGH, SLIDER_LOW, type GuessSettings, type Question } from './noteGuess'
import { pianoPayload } from './pianoSound'
import { pianoVoice } from '../../audio/pianoVoice'
import { read, readSchoolMode, write } from './settings'
import { typingLabels, useTypedKeys } from './typing'
import { clipFile, VOICE_DIR } from './voiceLines'

const STORE = 'casperaki.school.guessSettings'
/** Wrong tries on one note before its key lights up. */
const SHOW_AFTER = 2
/** How long "Right!" stays before the next note (ms). */
const NEXT_AFTER_MS = 900
const LABELS = typingLabels()

/** The tutor's lines that name no note (this game does not know which hand or finger plays). */
const PLAIN = Object.fromEntries(SITUATIONS.map((s) => [s, BANK[s].filter((l) => !l.includes('{'))])) as unknown as Record<Situation, readonly string[]>

function readSettings(): GuessSettings {
  const raw = read(STORE)
  if (raw === null) return DEFAULT_GUESS
  const g = JSON.parse(raw) as GuessSettings
  const ok = typeof g.low === 'number' && typeof g.high === 'number' && [g.treble, g.bass, g.sharps, g.flats].every((x) => typeof x === 'boolean')
  if (!ok) throw new Error(`Guess the notes: the remembered settings ${raw} are not settings`)
  return g
}

/** Tries shown as dots under the counts. */
const RECENT = 12

/** The score: big right and wrong counts, and the last tries as a row of dots (newest on the right). */
function Scoreboard({ right, wrong, recent }: { right: number; wrong: number; recent: readonly boolean[] }) {
  const tile = 'flex flex-1 flex-col items-center rounded-[14px] px-3 py-2'
  return (
    <div className="flex flex-col gap-2" aria-label={`${right} right, ${wrong} wrong`}>
      <div className="flex gap-2">
        <div className={`${tile} bg-emerald-400/15 ring-1 ring-emerald-400/40`}>
          <span className="text-[34px] font-bold leading-none text-emerald-300">✓ {right}</span>
          <span className="mt-1 text-[12px] uppercase tracking-wide text-emerald-200/70">right</span>
        </div>
        <div className={`${tile} bg-rose-400/15 ring-1 ring-rose-400/40`}>
          <span className="text-[34px] font-bold leading-none text-rose-300">✗ {wrong}</span>
          <span className="mt-1 text-[12px] uppercase tracking-wide text-rose-200/70">wrong</span>
        </div>
      </div>
      <div className="flex min-h-[18px] items-center gap-1.5" aria-hidden="true">
        {recent.map((ok, i) => (
          <span key={i} className={`h-3.5 w-3.5 rounded-full ${ok ? 'bg-emerald-400' : 'bg-rose-400'} ${i === recent.length - 1 ? 'scale-125 ring-2 ring-white/60' : ''}`} />
        ))}
      </div>
    </div>
  )
}

export function NoteGuessPage() {
  const [range, setRangeState] = useState<GuessSettings>(readSettings)
  const setRange = (r: GuessSettings) => {
    setRangeState(r)
    write(STORE, JSON.stringify(r))
  }
  const [question, setQuestion] = useState<Question | undefined>(undefined)
  const target = question?.pitch
  const [said, setSaid] = useState<string | undefined>(undefined)
  // What the last wrong try played, named for the child ("You played C3").
  const [played, setPlayed] = useState<string | undefined>(undefined)
  // Every try, oldest first: right or not.
  const [results, setResults] = useState<readonly boolean[]>([])
  const right = results.filter(Boolean).length
  const wrong = results.length - right
  const [missesHere, setMissesHere] = useState(0)
  const [held, setHeld] = useState<readonly number[]>([])
  const [error, setError] = useState<string | undefined>(undefined)
  const picker = useRef(new LinePicker(PLAIN, Math.random))
  const voice = useRef<Promise<void> | undefined>(undefined)
  const busy = useRef(false)

  const loadVoice = useCallback(() => {
    voice.current ??= (async () => {
      const ac = new AbortController()
      await pianoVoice.load(await pianoPayload(ac.signal), ac.signal)
    })().catch((err: unknown) => {
      setError(`The piano sound could not be loaded: ${err instanceof Error ? err.message : String(err)}`)
      throw err
    })
    return voice.current
  }, [])

  const say = (s: Situation) => {
    const text = picker.current.pick(s)
    setSaid(text)
    if (readSchoolMode() === 'casperaki') {
      pianoVoice.speak(`${VOICE_DIR}${clipFile(text)}`).catch((err: unknown) => setError(`Casperaki could not say "${text}": ${err instanceof Error ? err.message : String(err)}`))
    }
  }

  const next = (r: GuessSettings, previous: number | undefined) => {
    try {
      setQuestion(pickNote(r, previous, Math.random))
      setError(undefined)
    } catch (err) {
      setQuestion(undefined)
      setError(err instanceof Error ? err.message : String(err))
    }
    setMissesHere(0)
  }
  const start = () => {
    setError(undefined)
    void pianoVoice.unlock()
    void loadVoice().catch(() => {})
    setResults([])
    next(range, undefined)
    say('start')
  }

  const onKey = (pitch: number, on: boolean, velocity = 90) => {
    if (on) {
      setHeld((h) => (h.includes(pitch) ? h : [...h, pitch]))
      if (pianoVoice.loaded) pianoVoice.noteOn(pitch, velocity)
      else void loadVoice().then(() => pianoVoice.noteOn(pitch, velocity), () => {})
    } else {
      setHeld((h) => h.filter((p) => p !== pitch))
      if (pianoVoice.loaded) pianoVoice.noteOff(pitch)
    }
    if (!on || target === undefined || busy.current) return
    const verdict = judge(target, pitch)
    setResults((r) => [...r, verdict === 'right'])
    setPlayed(verdict === 'right' ? undefined : keyName(pitch))
    if (verdict === 'right') {
      say('checkupTick')
      busy.current = true
      setTimeout(() => {
        busy.current = false
        next(range, target)
      }, NEXT_AFTER_MS)
      return
    }
    setMissesHere((m) => m + 1)
    say(verdict === 'higher' ? 'wrongHigher' : 'wrongLower')
  }

  const midi = useMidiKeyboard((n) => onKey(n.pitch, n.on, n.velocity))
  useTypedKeys((pitch, on) => onKey(pitch, on))
  useEffect(() => () => pianoVoice.allOff(), [])

  // A new range while playing: the next note comes from it.
  const changeRange = (r: GuessSettings) => {
    if (r.low > r.high) return
    setRange(r)
    if (question !== undefined) next(r, undefined)
  }

  const shown = target !== undefined && missesHere >= SHOW_AFTER
  const lit = [
    ...held.map((pitch) => ({ pitch, color: target !== undefined && pitch === target ? '#22c55e' : '#ff0000' })),
    ...(shown && !held.includes(target) ? [{ pitch: target, color: '#f59e0b' }] : []),
  ]
  const keyboardRange = [range.low, range.high, 53, 60, 70].map((pitch) => ({ pitch, start: 0, length: 0 }))
  const slider = (label: string, value: number, onChange: (v: number) => void) => (
    <label className="flex flex-col gap-1 text-[14px] text-white/80">
      <span>
        {label}: <strong className="text-white">{keyName(value)}</strong>
      </span>
      <input type="range" min={SLIDER_LOW} max={SLIDER_HIGH} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
    </label>
  )

  const check = (label: string, field: 'treble' | 'bass' | 'sharps' | 'flats') => (
    <label className="inline-flex min-h-[44px] items-center gap-2 text-[14px] text-white/80">
      <input type="checkbox" checked={range[field]} onChange={(e) => changeRange({ ...range, [field]: e.target.checked })} className="h-5 w-5" />
      {label}
    </label>
  )

  return (
    <div className="suite-page-bg flex h-screen w-screen flex-col overflow-hidden text-white">
      <SchoolHeader />
      <main className="flex min-h-0 flex-1 bg-panel">
        <aside className="flex w-[300px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-line/60 p-3">
          <Link to="/schools/piano" className="inline-flex min-h-[36px] items-center text-[14px] text-white/55 hover:text-white">
            ‹ Piano school
          </Link>
          <h1 className="text-[18px] font-semibold">Guess the notes</h1>
          <p className="text-[14px] leading-snug text-white/65">A note appears on the staff. Play its key: on a MIDI keyboard, with the letters on your computer keys, or by tapping the keys.</p>
          {slider('Lowest note', range.low, (v) => changeRange({ ...range, low: v }))}
          {slider('Highest note', range.high, (v) => changeRange({ ...range, high: v }))}
          <div className="grid grid-cols-2 gap-x-3">
            {check('Treble clef', 'treble')}
            {check('Bass clef', 'bass')}
            {check('Sharps ♯', 'sharps')}
            {check('Flats ♭', 'flats')}
          </div>
          <button type="button" onClick={start} className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-emerald-400 px-5 text-[17px] font-semibold text-black hover:bg-emerald-300">
            {question === undefined ? '● Start' : '↻ Start again'}
          </button>
          {said ? (
            <p className="rounded-[10px] bg-sky-400/15 px-3 py-1.5 text-[17px] font-medium text-sky-50" role="status" aria-live="polite">
              {said}
              {played ? <span className="mt-1 block text-[14px] font-normal text-sky-100/80">You played {played}.</span> : null}
            </p>
          ) : null}
          {question !== undefined ? <Scoreboard right={right} wrong={wrong} recent={results.slice(-RECENT)} /> : null}
          {midi.state === 'connected' ? <p className="text-[13px] text-emerald-200/80">MIDI keyboard: {midi.name}</p> : null}
          {error ? (
            <p className="text-[14px] text-err" role="alert">
              {error}
            </p>
          ) : null}
        </aside>
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="mx-auto w-full max-w-[520px] shrink-0 p-3" data-question={question?.pitch}>
            {target === undefined ? (
              <p className="py-16 text-center text-[17px] text-white/55">Set the lowest and highest note, then press Start.</p>
            ) : (
              <Score abc={guessAbc(question!)} notes={[]} beats={4} songKey="C" bpm={60} timeSignature={FOUR_FOUR} beat={undefined} caption="" />
            )}
          </div>
          <div className="min-h-0 flex-1 px-4 pb-2">
            <Keyboard notes={keyboardRange} beat={undefined} bpm={60} scale={1.8} middleC fill lit={lit} onPress={(p, on) => onKey(p, on)} keyLabels={LABELS} />
          </div>
        </section>
      </main>
    </div>
  )
}
