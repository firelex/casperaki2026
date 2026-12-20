// The piano school's Pieces (owner 2026-12-20): the list of pieces, and one piece with its score, Play at three speeds,
// and its printable PDF.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import abcjs from 'abcjs'
import { Card } from '@teamsuzie/ui'

import { pianoVoice } from '../../audio/pianoVoice'
import { SchoolHeader } from '../../layout/SchoolHeader'
import { COMPOSERS, findPiece, henleWord, LEVELS, parseLevel, pieceNotes, PIECES, piecesBy, type LevelFilter, type Piece, type PieceNote } from './pieces'
import { pianoPayload } from './pianoSound'

const ON = 'cs-note-on'
/** Play-back speeds, as shares of the piece's own tempo. */
const SPEEDS = [0.5, 0.75, 1] as const
const BUTTON = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] border px-4 text-[15px]'

function Page({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-bg text-white">
      <SchoolHeader />
      <main className="min-h-0 flex-1 overflow-y-auto bg-[#1b1c1f] px-4 py-8 sm:px-6">
        <div className="mx-auto flex max-w-[1100px] flex-col gap-6">{children}</div>
      </main>
    </div>
  )
}

function Back({ to, label }: { to: string; label: string }) {
  return (
    <nav className="text-[14px] text-white/55" aria-label="Breadcrumb">
      <Link to={to} className="inline-flex min-h-[44px] items-center hover:text-white">
        ‹ {label}
      </Link>
    </nav>
  )
}

/** Henle's colours by word: easy green, medium amber, difficult red. */
const EAR_COLOUR = { easy: '#34d399', medium: '#fbbf24', difficult: '#f87171' } as const

/** A dog-ear (Eselsohr) in a card's top right corner: the corner folded down, in the colour of the piece's Henle level,
 *  with the level on the fold. */
function HenleEar({ level }: { level: number }) {
  const word = henleWord(level)
  return (
    <span className="pointer-events-none absolute right-0 top-0 h-[46px] w-[46px]" role="img" aria-label={`Henle level ${level} (${word})`} title={`Henle level ${level} (${word})`}>
      {/* the page behind the fold */}
      <span className="absolute inset-0 bg-[#1b1c1f]" style={{ clipPath: 'polygon(0 0, 100% 0, 100% 100%)' }} />
      {/* the folded flap */}
      <span className="absolute inset-0 shadow-lg" style={{ background: EAR_COLOUR[word], clipPath: 'polygon(0 0, 0 100%, 100% 100%)', borderBottomLeftRadius: 4 }} />
      <span className="absolute bottom-[5px] left-[7px] text-[15px] font-bold leading-none text-[#15161a]">{level}</span>
    </span>
  )
}

/** Every piece as a card: title, composer, where it comes from. A composer typed in the filter (suggested as it is
 *  typed) keeps only their pieces; it is kept in the address (?composer=), so a filtered list can be shared. */
export function PiecesPage() {
  const [params, setParams] = useSearchParams()
  const composer = params.get('composer') ?? ''
  const level = parseLevel(params.get('level'))
  const shown = typeof level === 'object' ? [] : piecesBy(composer, level)
  const set = (key: 'composer' | 'level', value: string) => {
    const next = new URLSearchParams(params)
    if (value === '' || value === 'any') next.delete(key)
    else next.set(key, value)
    setParams(next, { replace: true })
  }
  const setComposer = (value: string) => set('composer', value)
  const chosen: LevelFilter | undefined = typeof level === 'object' ? undefined : level
  const CHIP = 'min-h-[44px] rounded-full border px-4 text-[14px]'
  const chip = (value: LevelFilter, label: string, colour?: string) => (
    <button
      key={String(value)}
      type="button"
      role="radio"
      aria-checked={chosen === value}
      onClick={() => set('level', String(value))}
      className={`${CHIP} ${chosen === value ? 'border-white/60 bg-white/10 text-white' : 'border-line text-white/70 hover:border-white/40'}`}
    >
      {colour ? <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: colour }} aria-hidden="true" /> : null}
      {label}
    </button>
  )
  return (
    <Page>
      <Back to="/schools/piano" label="Piano school" />
      <div className="-mt-4">
        <h1 className="text-[22px] font-semibold">Pieces</h1>
        <p className="mt-1 max-w-[70ch] text-[14px] text-white/55">
          Short pieces for both hands from the Anna Magdalena Bach notebook, Handel, Mozart, Schumann's Album for the Young, Tchaikovsky and Burgmüller, and
          Schubert's Impromptus for advanced players. Each one plays at three speeds and prints from its PDF. The levels are the publisher Henle's, from 1 (easy) to 9 (very difficult).
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="composer-filter" className="text-[14px] text-white/70">
          Composer
        </label>
        <input
          id="composer-filter"
          type="search"
          list="composer-names"
          value={composer}
          onChange={(e) => setComposer(e.target.value)}
          placeholder="Type a name, e.g. Bach"
          autoComplete="off"
          className="min-h-[44px] w-[280px] rounded-[8px] border border-line bg-panel px-3 text-[15px] text-white placeholder:text-white/35 focus:border-white/50 focus:outline-none"
        />
        <datalist id="composer-names">
          {COMPOSERS.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <span className="text-[13px] text-white/50" aria-live="polite">
          {shown.length === PIECES.length ? `${PIECES.length} pieces` : `${shown.length} of ${PIECES.length} pieces`}
        </span>
        {composer !== '' ? (
          <button type="button" onClick={() => setComposer('')} className="min-h-[44px] rounded-[8px] border border-line px-3 text-[14px] text-white/75 hover:border-white/50">
            Show all
          </button>
        ) : null}
      </div>
      <div className="-mt-2 flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Henle level">
        <span className="mr-1 text-[14px] text-white/70">
          <a href="https://www.henle.de/en/levels-of-difficulty/" target="_blank" rel="noreferrer" className="underline decoration-white/30 hover:text-white">
            Henle level
          </a>
        </span>
        {chip('any', 'Any')}
        {LEVELS.map((l) => chip(l, String(l), EAR_COLOUR[henleWord(l)]))}
        {chip('ungraded', 'Not graded')}
      </div>
      {typeof level === 'object' ? (
        <p className="text-[15px] text-err" role="alert">
          {level.error}
        </p>
      ) : shown.length === 0 ? (
        <p className="text-[14px] text-white/60">No piece matches this composer and level.</p>
      ) : null}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
        {shown.map((p) => (
          <Link key={p.slug} to={`/schools/piano/pieces/${p.slug}`} className="block min-h-[44px] rounded-[12px] focus-visible:outline-2 focus-visible:outline-white">
            <Card className="relative flex h-full flex-col gap-1 overflow-hidden rounded-[12px] border-line bg-panel p-5 pr-12 text-white transition-colors hover:border-white/50">
              {p.henle ? <HenleEar level={p.henle.level} /> : null}
              <span className="text-[17px] font-semibold">{p.title}</span>
              <span className="text-[13px] text-white/70">{p.composer}</span>
              <span className="mt-auto pt-2 text-[12px] leading-snug text-white/45">{p.origin}</span>
              {p.henle ? null : <span className="text-[12px] text-white/45">Not graded by Henle</span>}
            </Card>
          </Link>
        ))}
      </div>
    </Page>
  )
}

/** The engraved elements of the note written at `startChar` (abcjs's element for that character). */
function elementsAt(tune: abcjs.TuneObject, startChar: number): SVGElement[] {
  const item = tune.getElementFromChar(startChar) as { abselem?: { elemset: SVGElement[] } } | null
  if (!item?.abselem) throw new Error(`Piece score: no engraved note at character ${startChar}`)
  return item.abselem.elemset
}

/** One piece: its score (engraved from its ABC), Play and Stop at a chosen speed, the notes sounding lit in red. */
export function PiecePage() {
  const params = useParams<{ piece: string }>()
  if (params.piece === undefined) throw new Error('PiecePage: the route has no :piece')
  const found = findPiece(params.piece)
  return (
    <Page>
      <Back to="/schools/piano/pieces" label="Pieces" />
      {'error' in found ? (
        <p className="text-[15px] text-err" role="alert">
          {found.error}
        </p>
      ) : (
        <PieceView key={found.slug} piece={found} />
      )}
    </Page>
  )
}

function PieceView({ piece }: { piece: Piece }) {
  const box = useRef<HTMLDivElement>(null)
  const tune = useRef<abcjs.TuneObject | undefined>(undefined)
  const notes = useRef<PieceNote[]>([])
  const stop = useRef<(() => void) | undefined>(undefined)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(0.75)
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle')
  const [error, setError] = useState<string>()

  useEffect(() => {
    const el = box.current
    if (!el) throw new Error('Piece score: the score box is not mounted')
    const [t] = abcjs.renderAbc(el, piece.abc, { add_classes: true, responsive: 'resize', staffwidth: 980, paddingtop: 10, paddingbottom: 10 })
    if (!t) throw new Error(`Piece ${piece.slug}: abcjs drew no tune`)
    tune.current = t
    notes.current = pieceNotes(t.setUpAudio({}).tracks)
    return () => stop.current?.()
  }, [piece])

  const play = useCallback(async () => {
    setError(undefined)
    try {
      await pianoVoice.unlock()
      if (!pianoVoice.loaded) {
        setState('loading')
        await pianoVoice.load(await pianoPayload(new AbortController().signal), new AbortController().signal)
      }
      const t = tune.current!
      const secPerQuarter = 60 / (piece.bpm * speed)
      const t0 = pianoVoice.now + 0.15
      const all = notes.current
      const silence = pianoVoice.schedule(all.map((n) => ({ pitch: n.pitch, velocity: n.velocity, at: t0 + n.start * secPerQuarter, length: n.length * secPerQuarter * 0.92 })))
      const end = Math.max(...all.map((n) => n.start + n.length))
      const els = all.map((n) => (n.startChar === undefined ? [] : elementsAt(t, n.startChar)))
      let lit: SVGElement[] = []
      let frame = 0
      const light = (next: SVGElement[]) => {
        for (const e of lit) e.classList.remove(ON)
        for (const e of next) e.classList.add(ON)
        lit = next
      }
      const finish = () => {
        cancelAnimationFrame(frame)
        silence()
        light([])
        stop.current = undefined
        setState('idle')
      }
      const tick = () => {
        const beat = (pianoVoice.now - t0) / secPerQuarter
        if (beat >= end) return finish()
        light(all.flatMap((n, i) => (n.start <= beat && beat < n.start + n.length ? els[i]! : [])))
        frame = requestAnimationFrame(tick)
      }
      stop.current = finish
      setState('playing')
      frame = requestAnimationFrame(tick)
    } catch (err) {
      setState('idle')
      setError(`The piece could not play: ${err instanceof Error ? err.message : String(err)}`)
    }
  }, [piece, speed])

  return (
    <>
      <div className="-mt-4">
        <h1 className="text-[22px] font-semibold">{piece.title}</h1>
        <p className="mt-1 text-[14px] text-white/70">{piece.composer}</p>
        <p className="mt-1 text-[13px] text-white/45">
          {piece.origin}. {piece.notes.join(' ')}
        </p>
        <p className="mt-1 text-[13px] text-white/60">
          {piece.henle ? (
            <a href={piece.henle.url} target="_blank" rel="noreferrer" className="underline decoration-white/30 hover:text-white">
              Henle level {piece.henle.level} ({henleWord(piece.henle.level)})
            </a>
          ) : (
            'Not graded by Henle'
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {state === 'playing' ? (
          <button type="button" onClick={() => stop.current?.()} className={`${BUTTON} border-white/60 bg-white/10 text-white`}>
            ■ Stop
          </button>
        ) : (
          <button type="button" disabled={state === 'loading'} onClick={() => void play()} className={`${BUTTON} border-emerald-300/60 font-semibold text-emerald-100 hover:bg-emerald-400/10 disabled:opacity-50`}>
            {state === 'loading' ? 'Loading the piano…' : '▶ Play'}
          </button>
        )}
        <div className="flex items-center gap-2" role="radiogroup" aria-label="Speed">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={speed === s}
              disabled={state === 'playing'}
              onClick={() => setSpeed(s)}
              className={`${BUTTON} ${speed === s ? 'border-white/60 bg-white/10 text-white' : 'border-line text-white/70'} disabled:opacity-50`}
            >
              {s === 1 ? 'Full speed' : s === 0.75 ? 'Medium' : 'Slow'}
            </button>
          ))}
        </div>
        <a href={piece.pdf} target="_blank" rel="noreferrer" className={`${BUTTON} ml-auto border-line text-white/85 hover:border-white/50`}>
          Print (PDF)
        </a>
      </div>
      {error ? (
        <p className="text-[15px] text-err" role="alert">
          {error}
        </p>
      ) : null}
      <div ref={box} className="score-sheet rounded-[6px] bg-[#fbfbfa] p-2 text-[#15161a] shadow-[0_2px_10px_rgba(0,0,0,0.4)]" aria-label="Score" />
    </>
  )
}
