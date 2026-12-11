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
import { again, beatOf, hear, namedBeat, newListen, type ListenModel } from './listening'
import { useMidiKeyboard, type MidiNote, type MidiStatus } from '../../midi/midi'
import { pianoVoice } from '../../audio/pianoVoice'
import { MIDDLE_C_ANCHORS, playFinger, type HandAnchors } from './liveHands'
import { useSchoolMode, useSoundHere } from './settings'
import { typingLabels, useTypedKeys } from './typing'
import { clipFile, VOICE_DIR } from './voiceLines'

/** The computer key on each piano key. */
const LABELS = typingLabels()

/** Quiet this long, mid-piece, and the tutor asks gently. */
const PAUSE_MS = 10_000
/** The tutor plays a note a moment after saying "listen". */
const PLAY_AFTER_MS = 500

/** The MIDI keyboard's status, when there is something to say (without one, the computer keys and taps still play). */
const MIDI_TEXT = (s: MidiStatus): string | undefined => {
  switch (s.state) {
    case 'connected':
      return `MIDI keyboard: ${s.name}`
    case 'refused':
      return `The browser refused the MIDI keyboard: ${s.why}`
    case 'none':
    case 'unsupported':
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
  const [model, setModel] = useState<ListenModel | undefined>(() => (exercise.notes.length > 0 ? newListen(exercise) : undefined))
  const modelRef = useRef(model)
  modelRef.current = model
  const held = useRef(new Set<number>())
  const [heldList, setHeldList] = useState<readonly number[]>([])
  // Where the hands are (they start with the thumbs on middle C and move when a key is out of reach), and the hand and
  // finger each held key was played with.
  const anchors = useRef<HandAnchors>(MIDDLE_C_ANCHORS)
  const fingers = useRef(new Map<number, { hand: 'right' | 'left'; finger: number }>())
  const [heldFingers, setHeldFingers] = useState<ReadonlyMap<number, { hand: 'right' | 'left'; finger: number }>>(new Map())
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

  // Casperaki follows and answers only after Start listening (owner 2026-12-07); before that the keys just sound.
  const [listening, setListening] = useState(false)
  // The note the key just played names, lit in the score when not following (undefined: the piece has no such key).
  const [named, setNamed] = useState<number | undefined>(undefined)
  const lastNamed = useRef<number | undefined>(undefined)
  // A key played since the piece last played back: the instrument shows the keys played (not the piece) until Play.
  const [touched, setTouched] = useState(false)
  useEffect(() => {
    if (playing) setTouched(false)
  }, [playing])
  const following = useRef(false)
  /** A key from the MIDI keyboard, the computer keyboard or a tap on the screen. A MIDI keyboard sounds here only when
   *  "Sound the keyboard here" is on (it may have its own speakers); typed and tapped keys always sound. */
  const onKey = (n: MidiNote, from: 'midi' | 'typed' | 'tapped') => {
    const audible = from !== 'midi' || sound
    if (n.on) {
      if (held.current.has(n.pitch)) return
      held.current.add(n.pitch)
      const f = playFinger(exercise, n.pitch, anchors.current)
      anchors.current = f.anchors
      fingers.current.set(n.pitch, { hand: f.hand, finger: f.finger })
      setTouched(true)
      if (audible) sounded(() => pianoVoice.noteOn(n.pitch, n.velocity))
    } else {
      if (!held.current.has(n.pitch)) return
      held.current.delete(n.pitch)
      fingers.current.delete(n.pitch)
      if (audible && pianoVoice.loaded) pianoVoice.noteOff(n.pitch)
    }
    setHeldList([...held.current])
    setHeldFingers(new Map(fingers.current))
    const m = modelRef.current
    // Naming notes (not following the piece): the score lights the note of the key played.
    if (n.on && !following.current) {
      lastNamed.current = namedBeat(exercise.notes, n.pitch, lastNamed.current) ?? lastNamed.current
      setNamed(namedBeat(exercise.notes, n.pitch, undefined) === undefined ? undefined : lastNamed.current)
    }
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
  const status = useMidiKeyboard((n) => onKey(n, 'midi'))
  const connected = status.state === 'connected'
  following.current = listening && !playing && model !== undefined

  // The computer keyboard as a piano (typing.ts).
  useTypedKeys((pitch, on) => onKey({ pitch, velocity: 90, on, timeStamp: performance.now() }, 'typed'))

  useEffect(() => {
    if (connected) void loadVoice().catch(() => {})
  }, [connected, loadVoice])

  // The keyboard gone: keys held down at that moment never sent their release.
  useEffect(() => {
    if (connected) return
    held.current.clear()
    fingers.current.clear()
    setHeldList([])
    setHeldFingers(new Map())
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

  // A long pause in the middle: asked gently, once per pause.
  useEffect(() => {
    if (!listening) return
    const id = setInterval(() => {
      const m = modelRef.current
      if (!following.current || !m || m.follow.at === 0 || m.follow.done || pauseSaid.current) return
      if (Date.now() - lastNoteAt.current > PAUSE_MS) {
        pauseSaid.current = true
        void say('pause')
      }
    }, 1000)
    return () => clearInterval(id)
  }, [listening, say])

  if (!model) return undefined

  const playAgain = () => {
    const m = again(model)
    modelRef.current = m
    setModel(m)
    setHighlight(undefined)
    void say('again')
  }
  const startListening = () => {
    // (A tap: the browser now lets the piano and Casperaki's voice sound.)
    void pianoVoice.unlock().then(() => setNeedsTap(pianoVoice.needsTap))
    void loadVoice().catch(() => {})
    setListening(true)
    lastNoteAt.current = Date.now()
    pauseSaid.current = false
    void say(exercise.kind === 'recital' ? 'recitalCheer' : 'start')
  }
  const stopListening = () => {
    setListening(false)
    setSaid(undefined)
    setHighlight(undefined)
    pianoVoice.hush()
  }
  const midiText = MIDI_TEXT(status)
  const done = model.follow.done
  const BIG = 'inline-flex min-h-[48px] items-center gap-2 rounded-full px-5 text-[17px] font-semibold'
  const bar = (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line/60 px-4 py-2" data-listen-bar>
      {listening ? (
        <button type="button" onClick={stopListening} className={`${BIG} border border-white/40 text-white hover:bg-white/10`}>
          <span aria-hidden="true">■</span> Stop listening
        </button>
      ) : (
        <button type="button" onClick={startListening} className={`${BIG} bg-emerald-400 text-black hover:bg-emerald-300`}>
          <span aria-hidden="true">●</span> Start listening
        </button>
      )}
      {needsTap && (listening || connected || mode === 'casperaki') ? (
        <button type="button" onClick={() => void pianoVoice.unlock().then(() => setNeedsTap(pianoVoice.needsTap))} className="inline-flex min-h-[44px] items-center rounded-full bg-amber-300 px-4 text-[15px] font-semibold text-black">
          {mode === 'casperaki' ? 'Tap here to hear Casperaki' : 'Tap here to hear the piano'}
        </button>
      ) : null}
      {listening && said ? (
        <p className="rounded-[10px] bg-sky-400/15 px-3 py-1.5 text-[17px] font-medium text-sky-50" role="status" aria-live="polite">
          {said}
        </p>
      ) : null}
      {listening && playing ? <span className="text-[13px] text-white/55">Listening again when the piece ends.</span> : null}
      {listening && done ? (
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
      <span className="ml-auto text-[13px] text-white/45">
        {midiText ? `${midiText} · ` : ''}Play on {connected ? 'it' : 'a MIDI keyboard'}, the letters on your computer keys, or tap the keys.
      </span>
      {voiceError ? (
        <p className="text-[14px] text-err" role="alert">
          {voiceError}
        </p>
      ) : null}
    </div>
  )
  return {
    listening,
    playing,
    live: !playing && (listening || touched),
    ...(named !== undefined && !following.current && !playing ? { namedBeat: named } : {}),
    following: following.current,
    press: (pitch: number, on: boolean) => onKey({ pitch, velocity: 90, on, timeStamp: performance.now() }, 'tapped'),
    keyLabels: LABELS,
    beat: following.current ? beatOf(model) : undefined,
    held: heldList,
    heldFingers,
    ...(highlight !== undefined ? { highlight } : {}),
    ticks: model.ticks,
    bar,
  }
}
