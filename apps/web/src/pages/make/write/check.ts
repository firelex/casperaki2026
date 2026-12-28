// The spelling and writing checker of a story or book (POST /api/assistant/make-check, apps/brain/src/make/checkRoute.ts):
// asking the brain, and keeping the notes it finds on the right words while the child edits.

export type CheckKind = 'spelling' | 'writing';
export type CheckPart = 'stories' | 'books';

/** A note on the child's text: its words (quote) at `start` in piece.text, and what to tell the child. */
export interface Note {
  readonly id: string;
  readonly kind: CheckKind;
  readonly quote: string;
  readonly start: number;
  readonly explain: string;
  /** Spelling: the quote with its spelling put right. */
  readonly fix?: string;
  /** Writing: a question or tip that helps the child fix it themselves. */
  readonly tip?: string;
  /** Writing: the rule in the book's words, and where it is taught. */
  readonly rule?: string;
  readonly book?: string;
  readonly chapter?: number;
  readonly chapterTitle?: string;
}

export type CheckState =
  | { readonly phase: 'idle' }
  /** of: 0 until the brain says how many parts there are. */
  | { readonly phase: 'checking'; readonly kind: CheckKind; readonly part: number; readonly of: number }
  | { readonly phase: 'error'; readonly message: string }
  | { readonly phase: 'shown'; readonly kind: CheckKind; readonly notes: readonly Note[]; readonly praise: string | null; readonly unplaced: number; readonly active: string | null };

export const IDLE: CheckState = { phase: 'idle' };

/** The most text one check takes: the brain's MAX_CHECK_TEXT. */
export const MAX_CHECK_TEXT = 40_000;
export const SORRY = 'The checker could not finish, please try again.';
export const TOO_LONG = 'That is too much to check at once. Select one chapter, then press the button again.';
export const NOTHING = 'There is nothing to check yet. Write something first!';

let runs = 0;

/** Checks the selected part of the text (or all of it, with nothing selected), telling onState as it goes. */
export async function runCheck(o: {
  kind: CheckKind;
  part: CheckPart;
  text: string;
  selection: { start: number; end: number };
  fetch: typeof globalThis.fetch;
  onState: (state: CheckState) => void;
}): Promise<void> {
  const selected = o.selection.end > o.selection.start;
  const offset = selected ? o.selection.start : 0;
  const text = selected ? o.text.slice(o.selection.start, o.selection.end) : o.text;
  if (!text.trim()) return o.onState({ phase: 'error', message: NOTHING });
  if (text.length > MAX_CHECK_TEXT) return o.onState({ phase: 'error', message: TOO_LONG });

  o.onState({ phase: 'checking', kind: o.kind, part: 0, of: 0 });
  const run = ++runs;
  let res: Response;
  try {
    res = await o.fetch('/api/assistant/make-check', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ check: o.kind, part: o.part, text }),
    });
  } catch (err) {
    console.error('[make-check] the brain could not be reached:', err instanceof Error ? err.name : typeof err);
    return o.onState({ phase: 'error', message: SORRY });
  }
  if (!res.ok) return o.onState({ phase: 'error', message: await refusal(res) });
  if (!res.body) throw new Error('The checker answered without a body.');

  const decoder = new TextDecoder();
  let buffered = '';
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffered += decoder.decode(chunk, { stream: true });
    let end: number;
    while ((end = buffered.indexOf('\n\n')) >= 0) {
      const line = buffered.slice(0, end).trim();
      buffered = buffered.slice(end + 2);
      if (!line.startsWith('data:')) continue;
      const event = JSON.parse(line.slice(5)) as
        | { type: 'progress'; part: number; of: number }
        | { type: 'done'; notes: Omit<Note, 'id'>[]; praise: string | null; unplaced: number }
        | { type: 'error'; message: string };
      if (event.type === 'progress') o.onState({ phase: 'checking', kind: o.kind, part: event.part, of: event.of });
      else if (event.type === 'error') return o.onState({ phase: 'error', message: event.message });
      else {
        const notes = event.notes.map((n, i) => ({ ...n, id: `${run}-${i}`, start: n.start + offset }));
        return o.onState({ phase: 'shown', kind: o.kind, notes, praise: event.praise, unplaced: event.unplaced, active: null });
      }
    }
  }
  console.error('[make-check] the answer ended before the check was done');
  o.onState({ phase: 'error', message: SORRY });
}

async function refusal(res: Response): Promise<string> {
  if (res.status === 401) return 'Sign in to use the checker.';
  if (res.status === 503) return 'The checker is not available right now.';
  if (res.status === 400) return ((await res.json()) as { error: string }).error;
  return SORRY;
}

/** The notes kept on their words in a changed text: a note stays where its words still are, moves to the nearest
 *  place they appear, and goes when they are no longer in the text. */
export function relocate(notes: readonly Note[], text: string): Note[] {
  const kept: Note[] = [];
  for (const n of notes) {
    if (text.startsWith(n.quote, n.start)) {
      kept.push(n);
      continue;
    }
    let best = -1;
    for (let i = text.indexOf(n.quote); i >= 0; i = text.indexOf(n.quote, i + 1)) {
      if (best < 0 || Math.abs(i - n.start) < Math.abs(best - n.start)) best = i;
    }
    if (best >= 0) kept.push({ ...n, start: best });
  }
  return kept;
}

/** A spelling note's fix put into the text: the note goes, and the notes after it move along. */
export function applyFix(text: string, notes: readonly Note[], id: string): { text: string; notes: Note[] } {
  const note = notes.find((n) => n.id === id);
  if (!note || note.fix === undefined) throw new Error(`There is no spelling note ${id} to put in.`);
  if (!text.startsWith(note.quote, note.start)) throw new Error(`The words of note ${id} are no longer at their place.`);
  const end = note.start + note.quote.length;
  const shift = note.fix.length - note.quote.length;
  const next = text.slice(0, note.start) + note.fix + text.slice(end);
  const rest = notes.filter((n) => n.id !== id).map((n) => (n.start >= end ? { ...n, start: n.start + shift } : n));
  return { text: next, notes: relocate(rest, next) };
}

/** The text cut into plain runs and highlighted runs, one per note (a note overlapping an earlier one is not
 *  highlighted, but still listed). */
export function segments(text: string, notes: readonly Note[]): { text: string; note?: Note }[] {
  const out: { text: string; note?: Note }[] = [];
  let at = 0;
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    if (n.start < at) continue;
    if (n.start > at) out.push({ text: text.slice(at, n.start) });
    out.push({ text: n.quote, note: n });
    at = n.start + n.quote.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
