// A poem's stanzas and syllables in make·words: the New stanza button's change to the text, and the syllable count
// beside each line (POST /api/make/syllables, apps/brain/src/make/syllableRoute.ts, from the pronouncing dictionary
// the rhymes use, no model). The poems book (chapter 5) counts syllables for haiku (5, 7, 5), cinquains (2, 4, 6, 8, 2)
// and limericks.

/**
 * The poem with a new stanza started at its end: a blank line after the last line, and the caret on the line under it.
 * The blank lines already at the end are taken off first, so pressing twice does not pile them up. An empty poem stays
 * empty, with the caret at its start.
 */
export function newStanza(text: string): { text: string; caret: number } {
  const base = text.replace(/\n\s*$/u, '');
  if (!base.trim()) return { text, caret: 0 };
  const out = `${base}\n\n`;
  return { text: out, caret: out.length };
}

/** As the brain counts a line: the syllables of the words it knows, and the words it does not know. */
export interface LineSyllables {
  readonly syllables: number;
  readonly unknown: readonly string[];
}

/** The count of each line that was asked about, by the line's text; or the message to show when it failed. */
export type SyllableCounts = { readonly lines: ReadonlyMap<string, LineSyllables> } | { readonly error: string };

/** What is shown beside a line: "5", or "5+?" when it has words the dictionary does not know. */
export const countLabel = (c: LineSyllables) => (c.unknown.length ? `${c.syllables}+?` : String(c.syllables));

/** Asks the brain for the syllables of each line of the poem that has words. */
export async function fetchSyllables(text: string, fetch: typeof globalThis.fetch): Promise<SyllableCounts> {
  const lines = [...new Set(text.split('\n').filter((l) => l.trim()))];
  let res: Response;
  try {
    res = await fetch('/api/make/syllables', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lines }) });
  } catch (err) {
    console.error('[make-syllables] the brain could not be reached:', err instanceof Error ? err.name : typeof err);
    return { error: 'The syllables could not be counted just now.' };
  }
  if (!res.ok) {
    if (res.status === 401) return { error: 'Sign in to count syllables.' };
    if (res.status === 400) return { error: ((await res.json()) as { error: string }).error };
    return { error: 'The syllables could not be counted just now.' };
  }
  const body = (await res.json()) as { lines: LineSyllables[] };
  if (body.lines.length !== lines.length) throw new Error(`The brain counted ${body.lines.length} lines of ${lines.length}.`);
  return { lines: new Map(lines.map((l, i) => [l, body.lines[i]])) };
}
