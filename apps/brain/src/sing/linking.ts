// Sung linking (owner 2026-12-12): rules applied to the notes Sing sends the singer, never stored in the song or shown
// in the piano roll. A singer runs a word's final "d" or "t" straight into a weak "h" word after it ("we'd have" is
// sung "wee-d'ave"); SoulX, given the "h", swallows the "d" on a short note instead.
import type { SungNote } from '@casperaki/song-schema';

/** Words whose "h" a singer drops after a final d or t (unstressed function words). */
const WEAK_H_WORDS: ReadonlySet<string> = new Set(['have', 'has', 'had', 'he', 'him', 'his', 'her']);
/** A rest this long or longer (beats) between the words: the singer breathes, nothing is linked. */
const LINK_GAP_BEATS = 0.25;
const EPS = 1e-6;

const bare = (word: string) => word.toLowerCase().replace(/[^a-z']/gu, '');

/**
 * The notes (in time order) as the singer sings them: a word ending in "d" or "t" followed straight on (a rest under
 * LINK_GAP_BEATS) by have, has, had, he, him, his or her loses that word's "h" ("we'd have" → W IY1 D | AE1 V). A
 * note going on with its word ("Wal-", or held "-") is never a word's start.
 */
export function linkedForSinging(notes: readonly SungNote[]): SungNote[] {
  const out = notes.map((n) => ({ ...n, phonemes: [...n.phonemes] }));
  for (let i = 1; i < out.length; i++) {
    const prev = out[i - 1]!;
    const n = out[i]!;
    if (n.start < prev.start - EPS) throw new Error(`linkedForSinging: the notes are not in time order (beat ${n.start})`);
    if (n.word === '-' || prev.word.endsWith('-')) continue;
    if (!WEAK_H_WORDS.has(bare(n.word)) || n.phonemes[0] !== 'hh' || n.phonemes.length < 2) continue;
    const last = prev.phonemes.at(-1);
    if (last !== 'd' && last !== 't') continue;
    if (n.start - (prev.start + prev.duration) >= LINK_GAP_BEATS - EPS) continue;
    out[i] = { ...n, phonemes: n.phonemes.slice(1) };
  }
  return out;
}
