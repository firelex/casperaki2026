// The piano school's Pieces (owner 2026-12-20): public-domain pieces at the level of the Anna Magdalena Bach notebook,
// each written by hand in ABC (pieces/*.abc) from a public-domain or Mutopia Project edition and checked note for note
// against that edition's MIDI. The score is the ABC itself; the printable copy is public/schools/piano/pieces/<slug>.pdf.

import type { HandSize } from './fingering'

export interface Piece {
  /** The file's name without .abc, e.g. "01-menuet-f-major-bwv-anh-113": the page's address and the PDF's name. */
  readonly slug: string
  readonly title: string
  readonly composer: string
  /** Where it comes from, e.g. "Notebook for Anna Magdalena Bach (1725), BWV Anh. 113". */
  readonly origin: string
  /** The source and licence lines (N:), e.g. "Typeset by … for the Mutopia Project; public domain (CC0)." */
  readonly notes: readonly string[]
  /** Quarter notes a minute when played back at full speed. */
  readonly bpm: number
  readonly abc: string
  readonly pdf: string
  /** The publisher G. Henle's difficulty level (1 easy to 9 very difficult) and the page it is given on; absent when
   *  Henle grades no edition of the piece. */
  readonly henle?: HenleLevel
  /** Whose hand its fingers are for: a grown pianist's from Henle level 5 (the concert pieces), else a child's. */
  readonly hand: HandSize
}

export interface HenleLevel {
  readonly level: number
  /** Henle's page for the edition that grades it: a record of the source, not shown (Casperaki 64 links to nothing
   *  outside it). */
  readonly url: string
}

/** Henle's words for its levels (https://www.henle.de/en/levels-of-difficulty/): 1-3 easy, 4-6 medium, 7-9 difficult. */
export function henleWord(level: number): 'easy' | 'medium' | 'difficult' {
  if (!Number.isInteger(level) || level < 1 || level > 9) throw new Error(`henleWord: ${level} is not a Henle level (1 to 9)`)
  return level <= 3 ? 'easy' : level <= 6 ? 'medium' : 'difficult'
}

const HN_349 = 'https://www.henle.de/en/Notebook-for-Anna-Magdalena-Bach/HN-349'
const HN_45 = 'https://www.henle.de/en/Album-for-the-Young-op.-68/HN-45'
const HN_22 = 'https://www.henle.de/en/Piano-Pieces/HN-22'
const HN_1726 = 'https://www.henle.de/en/25-Etudes-op.-100/HN-1726'
const HN_4 = 'https://www.henle.de/en/Impromptus-and-Moments-musicaux/HN-4'

/** Henle's level for every piece, read on Henle's pages on 2026-12-20; null where Henle publishes no graded edition
 *  (Handel's Aylesford pieces, Tchaikovsky's Op. 39, Zelter's song). Every piece must be listed. */
const HENLE: Readonly<Record<string, HenleLevel | null>> = {
  '01-menuet-f-major-bwv-anh-113': { level: 2, url: HN_349 },
  '02-menuet-g-major-bwv-anh-116': { level: 2, url: HN_349 },
  '03-menuet-g-minor-bwv-anh-115': { level: 1, url: HN_349 },
  '04-menuet-b-flat-major-bwv-anh-118': { level: 2, url: HN_349 },
  '05-polonaise-g-minor-bwv-anh-119': { level: 2, url: HN_349 },
  '06-menuet-a-minor-bwv-anh-120': { level: 2, url: HN_349 },
  '07-menuet-c-minor-bwv-anh-121': { level: 2, url: HN_349 },
  '08-musette-d-major-bwv-anh-126': { level: 1, url: HN_349 },
  '09-polonaise-d-minor-bwv-anh-128': { level: 2, url: HN_349 },
  '10-air-bwv-anh-131': { level: 1, url: HN_349 },
  '11-mozart-menuett-f-major-k2': { level: 1, url: HN_22 },
  '12-handel-menuet-i-aylesford-9': null,
  '13-handel-menuet-ii-aylesford-10': null,
  '14-handel-menuet-aylesford-12': null,
  '15-handel-menuet-i-aylesford-14': null,
  '16-handel-menuet-ii-aylesford-15': null,
  '17-schumann-melodie-op68-1': { level: 2, url: HN_45 },
  '18-schumann-soldatenmarsch-op68-2': { level: 2, url: HN_45 },
  '19-schumann-traellerliedchen-op68-3': { level: 2, url: HN_45 },
  '20-schumann-choral-op68-4': { level: 3, url: HN_45 },
  '21-schumann-stueckchen-op68-5': { level: 2, url: HN_45 },
  '22-schumann-wilder-reiter-op68-8': { level: 3, url: HN_45 },
  '23-tchaikovsky-old-french-song': null,
  '24-burgmuller-la-candeur': { level: 1, url: HN_1726 },
  '25-burgmuller-la-pastorale': { level: 1, url: HN_1726 },
  '26-menuett-g-major-bwv-anh-114': { level: 1, url: HN_349 },
  '27-der-kuckuck-und-der-esel': null,
  '28-schubert-impromptu-c-minor-d899-1': { level: 6, url: HN_4 },
  '29-schubert-impromptu-e-flat-major-d899-2': { level: 6, url: HN_4 },
  '30-schubert-impromptu-g-flat-major-d899-3': { level: 6, url: HN_4 },
  '31-schubert-impromptu-a-flat-major-d899-4': { level: 6, url: HN_4 },
  '32-schubert-impromptu-f-minor-d935-1': { level: 7, url: HN_4 },
  '33-schubert-impromptu-a-flat-major-d935-2': { level: 5, url: HN_4 },
  '34-schubert-impromptu-b-flat-major-d935-3': { level: 6, url: HN_4 },
  '35-schubert-impromptu-f-minor-d935-4': { level: 8, url: HN_4 },
}

/** Play-back speeds (quarter notes a minute) for the pieces whose score gives a tempo word, not a number. Chosen by
 *  hand from the word and the piece. */
const TEMPO_FOR_WORD: Readonly<Record<string, number>> = {
  '12-handel-menuet-i-aylesford-9': 72,
  '13-handel-menuet-ii-aylesford-10': 96,
  '14-handel-menuet-aylesford-12': 100,
  '15-handel-menuet-i-aylesford-14': 90,
  '16-handel-menuet-ii-aylesford-15': 96,
  '17-schumann-melodie-op68-1': 88,
  '18-schumann-soldatenmarsch-op68-2': 108,
  '19-schumann-traellerliedchen-op68-3': 88,
  '20-schumann-choral-op68-4': 66,
  '21-schumann-stueckchen-op68-5': 92,
  '22-schumann-wilder-reiter-op68-8': 150,
  '23-tchaikovsky-old-french-song': 72,
  '24-burgmuller-la-candeur': 112,
  '25-burgmuller-la-pastorale': 84,
  '26-menuett-g-major-bwv-anh-114': 108,
  '27-der-kuckuck-und-der-esel': 108,
  '28-schubert-impromptu-c-minor-d899-1': 92,
  '29-schubert-impromptu-e-flat-major-d899-2': 168,
  '30-schubert-impromptu-g-flat-major-d899-3': 96,
  '31-schubert-impromptu-a-flat-major-d899-4': 152,
  '32-schubert-impromptu-f-minor-d935-1': 96,
  '33-schubert-impromptu-a-flat-major-d935-2': 104,
  '34-schubert-impromptu-b-flat-major-d935-3': 104,
  '35-schubert-impromptu-f-minor-d935-4': 112,
}

/** The first value of a header field ("T:"), or an error naming the piece and the field. */
function field(slug: string, abc: string, name: string): string {
  const m = new RegExp(`^${name}:(.+)$`, 'mu').exec(abc)
  if (!m) throw new Error(`Piece ${slug}: the ABC has no ${name}: line`)
  return m[1]!.trim()
}

/** A piece from its ABC file: title, composer and origin from its header, its tempo from Q:1/4=n or the word table. */
export function readPiece(slug: string, abc: string): Piece {
  const q = field(slug, abc, 'Q')
  const numeric = /^1\/4=(\d+)$/u.exec(q)
  const word = TEMPO_FOR_WORD[slug]
  if (numeric && word !== undefined) throw new Error(`Piece ${slug}: the score gives a tempo (${q}) and the word table another (${word})`)
  if (!numeric && word === undefined) throw new Error(`Piece ${slug}: the score's tempo "${q}" is a word, and the word table has no speed for it`)
  const notes = [...abc.matchAll(/^N:(.+)$/gmu)].map((m) => m[1]!.trim())
  if (notes.length === 0) throw new Error(`Piece ${slug}: the ABC has no N: line with its source and licence`)
  return {
    slug,
    title: field(slug, abc, 'T'),
    composer: field(slug, abc, 'C'),
    origin: field(slug, abc, 'O'),
    notes,
    bpm: numeric ? Number(numeric[1]) : word!,
    abc,
    pdf: `/schools/piano/pieces/${slug}.pdf`,
    ...henleOf(slug),
    // An ungraded piece (null in the table) is one of the school's own, for a child's hand.
    hand: HENLE[slug] !== null && HENLE[slug]!.level >= 5 ? 'adult' : 'child',
  }
}

function henleOf(slug: string): { henle?: HenleLevel } {
  const h = HENLE[slug]
  if (h === undefined) throw new Error(`Piece ${slug}: the Henle table does not list it (give its level, or null when Henle grades none)`)
  if (h !== null) henleWord(h.level)
  return h === null ? {} : { henle: h }
}

const FILES = import.meta.glob<string>('./pieces/*.abc', { query: '?raw', import: 'default', eager: true })

/** Every piece, in the files' order. */
export const PIECES: readonly Piece[] = Object.entries(FILES)
  .map(([path, abc]) => {
    const m = /\/([^/]+)\.abc$/u.exec(path)
    if (!m) throw new Error(`Pieces: "${path}" is not an .abc file`)
    return readPiece(m[1]!, abc)
  })
  .sort((a, b) => a.slug.localeCompare(b.slug))

for (const slug of Object.keys(HENLE)) {
  if (!PIECES.some((p) => p.slug === slug)) throw new Error(`Pieces: the Henle table names "${slug}", which is no piece`)
}
for (const slug of Object.keys(TEMPO_FOR_WORD)) {
  if (!PIECES.some((p) => p.slug === slug)) throw new Error(`Pieces: the word table names "${slug}", which is no piece`)
}

/** Every composer once, in the order of their first piece (as the list shows them). */
export const COMPOSERS: readonly string[] = [...new Set(PIECES.map((p) => p.composer))]

/** Each composer's surname once, in alphabetical order (owner, 2026-12-28): the composer filter's buttons. A piece attributed
 *  ("Johann Sebastian Bach (attributed to Christian Petzold)") counts under the name before the brackets. */
export const COMPOSER_NAMES: readonly string[] = [...new Set(COMPOSERS.map((c) => c.replace(/\s*\(.*\)\s*$/u, '').trim().split(/\s+/u).at(-1)!))].sort((a, b) => a.localeCompare(b, 'en'))

/** Letters only, lower case, accents dropped ("Burgmüller" → "burgmuller"), so a name matches however it is typed. */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The Henle levels the pieces have, lowest first. */
export const LEVELS: readonly number[] = [...new Set(PIECES.flatMap((p) => (p.henle ? [p.henle.level] : [])))].sort((a, b) => a - b)

/** A level filter: any level, one Henle level, or the pieces Henle does not grade. */
export type LevelFilter = 'any' | 'ungraded' | number

/** The pieces whose composer contains what was typed (every piece when nothing was) and that pass the level filter. */
export function piecesBy(typed: string, level: LevelFilter = 'any'): readonly Piece[] {
  const want = plain(typed.trim())
  return PIECES.filter(
    (p) => plain(p.composer).includes(want) && (level === 'any' || (level === 'ungraded' ? p.henle === undefined : p.henle?.level === level)),
  )
}

/** The level filter an address gives (?level=2, ?level=ungraded; none: any), or an error naming what is wrong. */
export function parseLevel(value: string | null): LevelFilter | { error: string } {
  if (value === null || value === '') return 'any'
  if (value === 'ungraded') return 'ungraded'
  const n = Number(value)
  if (LEVELS.includes(n)) return n
  return { error: `No piece has the level "${value}".` }
}

export function findPiece(slug: string): Piece | { error: string } {
  return PIECES.find((p) => p.slug === slug) ?? { error: `The piano school has no piece "${slug}".` }
}

/** A note to play back: pitch, loudness (0-127), and its start and length in quarter notes. */
export interface PieceNote {
  readonly pitch: number
  readonly velocity: number
  readonly start: number
  readonly length: number
  /** Where the note is written in the ABC (abcjs's character position), to light it in the score. abcjs gives
   *  none for grace notes and ornaments (a trill, a mordent, and the note it ends on): those play without lighting. */
  readonly startChar?: number
}

/** The notes abcjs plays for a piece (its tune's audio tracks: repeats taken, ornaments played out), in quarter notes,
 *  sorted by start. abcjs gives starts and lengths in whole notes. */
export function pieceNotes(tracks: readonly (readonly { cmd: string; pitch?: number; volume?: number; start?: number; duration?: number; startChar?: number }[])[]): PieceNote[] {
  const out: PieceNote[] = []
  for (const track of tracks) {
    for (const e of track) {
      if (e.cmd !== 'note') continue
      if (e.pitch === undefined || e.volume === undefined || e.start === undefined || e.duration === undefined)
        throw new Error(`pieceNotes: a note event lacks pitch, volume, start or duration (${JSON.stringify(e)})`)
      out.push({ pitch: e.pitch, velocity: Math.min(127, e.volume), start: e.start * 4, length: e.duration * 4, ...(e.startChar !== undefined ? { startChar: e.startChar } : {}) })
    }
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
}
