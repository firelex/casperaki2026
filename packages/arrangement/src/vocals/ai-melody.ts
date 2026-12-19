// The AI's vocal melody (docs/superpowers/specs/2026-12-19-write-melody-three-ways-design.md): the notes the AI
// songwriter (ACE Music Flash) wrote for a section, kept as it wrote them (generator param `aiMelody`, by section), so
// the words, now and whenever they are written again, are recut onto the AI's own rhythm as lyrics-first songs are
// (recut.ts): one note per syllable, a line per two bars, the AI's rhythm kept wherever it already fits the words. Each
// note sung takes the pitch the AI sings at its start.

import { z } from 'zod';

import { pitchAt } from '../edits/lead-melody-copy.js';
import type { PlayedNote } from '../edits/played-melody.js';
import { notesAsPrecedent, recutRhythm } from './recut.js';

export const AI_MELODY_PARAM = 'aiMelody';

const LINE_BARS = 2;
const BEATS_PER_BAR = 4;
const EPS = 1e-6;

export const AiNoteSchema = z.object({ start: z.number().min(0), duration: z.number().positive(), midi: z.number().int().min(0).max(127) }).strict();
export const AiSectionMelodySchema = z.object({ bars: z.number().int().positive(), notes: z.array(AiNoteSchema).min(1) }).strict();
export const AiMelodySchema = z.record(z.string().min(1), AiSectionMelodySchema);
export type AiSectionMelody = z.infer<typeof AiSectionMelodySchema>;
export type AiMelody = z.infer<typeof AiMelodySchema>;

/** The song's AI melodies, by section (none: an empty record). */
export function aiMelodyOf(params: Readonly<Record<string, unknown>> | undefined): AiMelody {
  const raw = params?.[AI_MELODY_PARAM];
  return raw === undefined ? {} : AiMelodySchema.parse(raw);
}

/** How many lyric lines a section of `bars` bars takes: a line per two bars (an odd last bar takes none). */
export const aiLinesFor = (bars: number): number => Math.floor(bars / LINE_BARS);

/**
 * The AI's melody with `lines` sung on it: its rhythm recut to the words over the section's even bars (an odd last bar
 * is left unsung), each note at the pitch the AI sings at its start (the AI note sounding then, else the nearest one).
 * `lines` must be one per two bars.
 */
export function wordsOnAiMelody(ai: AiSectionMelody, lines: readonly string[], opts: { readonly bpm: number }): PlayedNote[] {
  const bars = aiLinesFor(ai.bars) * LINE_BARS;
  if (bars === 0) throw new Error(`the AI's section of ${ai.bars} bar is too short for a line of words`);
  if (lines.length * LINE_BARS !== bars) throw new Error(`${lines.length} lines for ${bars} bars (one line per ${LINE_BARS} bars) on the AI's melody`);
  const end = bars * BEATS_PER_BAR;
  const inside = ai.notes
    .filter((n) => n.start < end - EPS)
    .map((n) => ({ start: n.start, duration: Math.min(n.duration, end - n.start), midi: n.midi }));
  if (inside.length === 0) throw new Error(`the AI sings nothing in the first ${bars} bars of the section`);
  const recut = recutRhythm(notesAsPrecedent('ai', bars, inside), lines, { bpm: opts.bpm, bars });
  return recut.notes.map((n) => ({ start: n.start, duration: n.duration, midi: pitchAt(inside, n.start) }));
}
