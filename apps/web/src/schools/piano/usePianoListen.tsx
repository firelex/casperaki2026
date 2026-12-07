// The piano school listening to the child through a MIDI keyboard (docs/superpowers/specs/2026-12-07-piano-school-
// beyer-design.md, "Listening and tutoring"). With a keyboard connected the page waits for the child's first note
// (owner's choice); Listen plays the piece first, and following goes on after it. The child's keys sound here (unless
// switched off); the tutor's words show for the parent to read out; its "listen, this is G" plays the key.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import type { PlaybackPayload } from '../../api/playback'
import type { ListenState } from '../school'
import type { Exercise } from './exercise'
import { BANK, LinePicker, type Situation } from './lines'
import { again, beatOf, hear, newListen, type ListenModel } from './listening'
import { useMidiKeyboard, type MidiNote, type MidiStatus } from './midi'
import { pianoVoice } from './pianoVoice'
import { useSchoolMode, useSoundHere } from './settings'
import { clipFile, VOICE_DIR } from './voiceLines'

/** Quiet this long, mid-piece, and the tutor asks gently. */
const PAUSE_MS = 10_000
/** The tutor plays a note a moment after saying "listen". */
const PLAY_AFTER_MS = 500

const STATUS_TEXT = (s: MidiStatus, playing: boolean): string | undefined => {
  switch (s.state) {
    case 'connected':
      return playing ? `Keyboard: ${s.name}. Listening again when the piece ends.` : `Keyboard: ${s.name}. Casperaki is listening.`
    case 'none':
      return 'No keyboard connected.'
    case 'unsupported':
      return 'This browser cannot hear a keyboard (it needs Chrome or Edge).'
    case 'refused':
      return `The browser refused the keyboard: ${s.why}`
    case 'asking':
      return undefined
  }
}

export function usePianoListen(
  exercise: Exercise,
  { playing, nextHref }: { playing: boolean; nextHref: string | undefined },
  loadPayload: (signal: AbortSignal) => Promise<PlaybackPayload>,
): ListenState | undefined {
  const [sound] = useSoundHere()
  const [mode] = useSchoolMode()
  // The browser lets the piano (and Casperaki's voice) sound only after a tap or key press on the page.
  const [needsTap, setNeedsTap] = useState(false)
  const picker = useRef(new LinePicker(BANK, Math.random))
  const [model, setModel] = useState<ListenModel | undefined>(() => (exercise.notes.length > 0 && exercise.kind !== 'learn' ? newListen(exercise) : undefined))
  const modelRef = useRef(model)
  modelRef.current = model
  const held = useRef(new Set<number>())
  const [heldList, setHeldList] = useState<readonly number[]>([])
  const [said, setSaid] = useState<string | undefined>(undefined)
  const [highlight, setHighlight] = useState<number | undefined>(undefined)
  const [voiceError, setVoiceError] = useState<string | undefined>(undefined)
  const lastNoteAt = useRef(0)
  const pauseSaid = useRef(false)
  // Notes the tutor is about to play or is playing: cancelled when the page goes.
  const timers = useRef(new Set<() => void>())

  // A tutor line: shown, and in Casperaki mode spoken. Resolves once it has been said (at once in parent mode).
  const say = useCallback(
    async (s: Situation, slots: Readonly<Record<string, string>> = {}): Promise<void> => {
      const text = picker.current.pick(s, slots)
      setSaid(text)
      if (mode !== 'casperaki') return
      try {
        if ((await pianoVoice.speak(`${VOICE_DIR}${clipFile(text)}`)) === 'needs a tap') setNeedsTap(true)
      } catch (err) {
        setVoiceError(`Casperaki could not say "${text}": ${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [mode],
  )

  // The piano sound, loaded once a keyboard is connected (the same concert grand as the exercises).
  const voice = useRef<Promise<void> | undefined>(undefined)
  const loadVoice = useCallback((): Promise<void> => {
    voice.current ??= (async () => {
      const ac = new AbortController()
      const payload = await loadPayload(ac.signal)
      await pianoVoice.load(payload, ac.signal)
      setNeedsTap(pianoVoice.needsTap)
    })().catch((err: unknown) => {
      const why = err instanceof Error ? err.message : String(err)
      setVoiceError(`The piano sound could not be loaded: ${why}`)
      throw err
    })
    return voice.current
  }, [loadPayload])
  const sounded = (f: () => void) => {
    if (pianoVoice.loaded) f()
    else loadVoice().then(f, () => {})
  }

  const following = useRef(false)
  const onNote = (n: MidiNote) => {
    if (n.on) {
      held.current.add(n.pitch)
      if (sound) sounded(() => pianoVoice.noteOn(n.pitch, n.velocity))
    } else {
      held.current.delete(n.pitch)
      if (sound && pianoVoice.loaded) pianoVoice.noteOff(n.pitch)
    }
    setHeldList([...held.current])
    const m = modelRef.current
    if (!n.on || !following.current || !m) return
    lastNoteAt.current = Date.now()
    pauseSaid.current = false
    const others = new Set([...held.current].filter((p) => p !== n.pitch))
    const out = hear(m, n.pitch, others, performance.now())
    modelRef.current = out.model
    setModel(out.model)
    if (out.action) {
      const spoken = say(out.action.say, out.action.slots)
      setHighlight(out.action.highlight)
      const p = out.action.playPitch
      if (p !== undefined) {
        // The note comes after the words ("Listen, this is G").
        let stop: (() => void) | undefined
        let id: ReturnType<typeof setTimeout> | undefined
        let cancelled = false
        const cancel = () => {
          cancelled = true
          clearTimeout(id)
          stop?.()
        }
        timers.current.add(cancel)
        void spoken.then(() => {
          if (!cancelled) id = setTimeout(() => sounded(() => (stop = pianoVoice.play(p))), PLAY_AFTER_MS)
        })
      }
    } else if (out.settled) {
      // Back on track with nothing new to say: the last correction and the lit key go.
      setSaid(undefined)
      setHighlight(undefined)
    }
  }
  const status = useMidiKeyboard(onNote)
  const connected = status.state === 'connected'
  following.current = connected && !playing && model !== undefined

  useEffect(() => {
    if (connected) void loadVoice().catch(() => {})
  }, [connected, loadVoice])

  // The keyboard gone: keys held down at that moment never sent their release.
  useEffect(() => {
    if (connected) return
    held.current.clear()
    setHeldList([])
    if (pianoVoice.loaded) pianoVoice.allOff()
  }, [connected])

  // The first tap or key press on the page lets the piano sound.
  useEffect(() => {
    if (!needsTap) return
    const unlock = () => void pianoVoice.unlock().then(() => setNeedsTap(pianoVoice.needsTap))
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [needsTap])

  // Leaving the page: nothing goes on sounding.
  useEffect(
    () => () => {
      for (const cancel of timers.current) cancel()
      timers.current.clear()
      if (pianoVoice.loaded) pianoVoice.allOff()
      pianoVoice.hush()
    },
    [],
  )

  // The first words, once the keyboard is there.
  const greeted = useRef(false)
  useEffect(() => {
    // (In Casperaki mode the item's own line, spoken as it opens, is the greeting.)
    if (!connected || playing || !model || greeted.current || mode === 'casperaki') return
    greeted.current = true
    void say(exercise.kind === 'recital' ? 'recitalCheer' : 'start')
  }, [connected, playing, model, exercise.kind, say, mode])

  // A long pause in the middle: asked gently, once per pause.
  useEffect(() => {
    if (!connected) return
    const id = setInterval(() => {
      const m = modelRef.current
      if (!following.current || !m || m.follow.at === 0 || m.follow.done || pauseSaid.current) return
      if (Date.now() - lastNoteAt.current > PAUSE_MS) {
        pauseSaid.current = true
        void say('pause')
      }
    }, 1000)
    return () => clearInterval(id)
  }, [connected, say])

  if (!model) return undefined

  const playAgain = () => {
    const m = again(model)
    modelRef.current = m
    setModel(m)
    setHighlight(undefined)
    void say('again')
  }
  const statusText = STATUS_TEXT(status, playing)
  const done = model.follow.done
  const bar = (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line/60 px-4 py-2" data-listen-bar>
      {(connected || mode === 'casperaki') && needsTap ? (
        <button type="button" onClick={() => void pianoVoice.unlock().then(() => setNeedsTap(pianoVoice.needsTap))} className="inline-flex min-h-[44px] items-center rounded-full bg-amber-300 px-4 text-[15px] font-semibold text-black">
          {mode === 'casperaki' ? 'Tap here to hear Casperaki' : 'Tap here to hear the piano'}
        </button>
      ) : null}
      {statusText ? <span className={`text-[13px] ${connected ? 'text-emerald-200/80' : 'text-white/45'}`}>{statusText}</span> : null}
      {connected && said ? (
        <p className="rounded-[10px] bg-sky-400/15 px-3 py-1.5 text-[17px] font-medium text-sky-50" role="status" aria-live="polite">
          {said}
        </p>
      ) : null}
      {connected && done ? (
        <span className="flex items-center gap-2">
          <button type="button" onClick={playAgain} className="inline-flex min-h-[44px] items-center rounded-full bg-white px-5 text-[16px] font-semibold text-black hover:bg-white/85">
            Again
          </button>
          {nextHref ? (
            <Link to={nextHref} className="inline-flex min-h-[44px] items-center rounded-full border border-white/50 px-5 text-[16px] font-semibold text-white hover:bg-white/10">
              Next one ›
            </Link>
          ) : null}
        </span>
      ) : null}
      {voiceError ? (
        <p className="text-[14px] text-err" role="alert">
          {voiceError}
        </p>
      ) : null}
    </div>
  )
  return {
    following: following.current,
    beat: following.current ? beatOf(model) : undefined,
    held: heldList,
    ...(highlight !== undefined ? { highlight } : {}),
    ticks: model.ticks,
    bar,
  }
}
