// The piano school's Pieces (owner 2026-12-20): public-domain pieces at the level of the Anna Magdalena Bach notebook,
// each written by hand in ABC (pieces/*.abc) from a public-domain or Mutopia Project edition and checked note for note
// against that edition's MIDI. The score is the ABC itself; the printable copy is public/schools/piano/pieces/<slug>.pdf.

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
  }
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

for (const slug of Object.keys(TEMPO_FOR_WORD)) {
  if (!PIECES.some((p) => p.slug === slug)) throw new Error(`Pieces: the word table names "${slug}", which is no piece`)
}

/** Every composer once, in the order of their first piece (as the list shows them). */
export const COMPOSERS: readonly string[] = [...new Set(PIECES.map((p) => p.composer))]

/** Letters only, lower case, accents dropped ("Burgmüller" → "burgmuller"), so a name matches however it is typed. */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The pieces whose composer contains what was typed (every piece when nothing was). */
export function piecesBy(typed: string): readonly Piece[] {
  const want = plain(typed.trim())
  return PIECES.filter((p) => plain(p.composer).includes(want))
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
