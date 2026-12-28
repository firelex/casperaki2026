// The rhyme suggester of a poem in make·words: the word the child marks, asking the brain for its rhymes
// (GET /api/make/rhymes, apps/brain/src/make/rhymeRoute.ts, from a pronouncing dictionary, no model), and the poem's
// rhyme scheme (POST /api/make/rhyme-scheme).

/** As the brain answers: perfect rhymes in groups by syllables, then near rhymes; the commonest words first. */
export interface Rhymes {
  readonly word: string;
  readonly known: boolean;
  readonly perfect: readonly { readonly syllables: number; readonly words: readonly string[] }[];
  readonly near: readonly string[];
}

export type RhymeState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'looking'; readonly word: string }
  | { readonly phase: 'shown'; readonly rhymes: Rhymes; readonly copied: string | null }
  | { readonly phase: 'error'; readonly message: string };

export const IDLE: RhymeState = { phase: 'idle' };
export const MARK_A_WORD = 'Mark a word first: double-click it, then press Rhymes.';
export const ONE_WORD = 'Mark just one word to find its rhymes.';
export const SORRY = 'The rhymes could not be found just now. Please try again.';

const LETTERS = /[A-Za-z’']/;

export type Marked = { readonly kind: 'word'; readonly word: string } | { readonly kind: 'none' } | { readonly kind: 'many' };

/** The word the child has marked: the selected word, or, with nothing selected, the word the caret is in or next to. */
export function wordAt(text: string, start: number, end: number): Marked {
  if (end > start) {
    const picked = text.slice(start, end).trim().replace(/^[^A-Za-z’']+|[^A-Za-z’']+$/g, '');
    if (!picked) return { kind: 'none' };
    return /^[A-Za-z’']+$/.test(picked) ? { kind: 'word', word: picked } : { kind: 'many' };
  }
  let a = start;
  let b = start;
  while (a > 0 && LETTERS.test(text[a - 1])) a--;
  while (b < text.length && LETTERS.test(text[b])) b++;
  const word = text.slice(a, b).replace(/^[’']+|[’']+$/g, '');
  return word ? { kind: 'word', word } : { kind: 'none' };
}

let runs = 0;

/** Asks the brain for the rhymes of a word, telling onState as it goes (a later ask makes an earlier answer stale). */
export async function lookUpRhymes(o: { word: string; fetch: typeof globalThis.fetch; onState: (state: RhymeState) => void }): Promise<void> {
  const run = ++runs;
  o.onState({ phase: 'looking', word: o.word });
  let res: Response;
  try {
    res = await o.fetch(`/api/make/rhymes?word=${encodeURIComponent(o.word)}`);
  } catch (err) {
    console.error('[make-rhymes] the brain could not be reached:', err instanceof Error ? err.name : typeof err);
    if (run === runs) o.onState({ phase: 'error', message: SORRY });
    return;
  }
  const state = res.ok ? ({ phase: 'shown', rhymes: (await res.json()) as Rhymes, copied: null } as const) : ({ phase: 'error', message: await refusal(res) } as const);
  if (run === runs) o.onState(state);
}

/** A poem's rhyme scheme: one string per stanza ("ABAB"; null for a stanza with too many sounds to letter), or the
 *  message to show when it could not be worked out. */
export type RhymeScheme = { readonly stanzas: readonly (string | null)[] } | { readonly error: string };

/** Asks the brain for the poem's rhyme scheme. */
export async function fetchRhymeScheme(text: string, fetch: typeof globalThis.fetch): Promise<RhymeScheme> {
  let res: Response;
  try {
    res = await fetch('/api/make/rhyme-scheme', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
  } catch (err) {
    console.error('[make-rhymes] the brain could not be reached:', err instanceof Error ? err.name : typeof err);
    return { error: 'The rhyme scheme could not be worked out just now.' };
  }
  if (!res.ok) return { error: await refusal(res) };
  return (await res.json()) as { stanzas: (string | null)[] };
}

async function refusal(res: Response): Promise<string> {
  if (res.status === 401) return 'Sign in to find rhymes.';
  if (res.status === 400) return ((await res.json()) as { error: string }).error;
  return SORRY;
}

/** "1 syllable", "2 syllables". */
export const syllables = (n: number) => (n === 1 ? '1 syllable' : `${n} syllables`);
