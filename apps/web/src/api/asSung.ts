/**
 * The lead's notes as the singer gets them — matches `apps/brain/src/routes/songs.ts`:
 *   GET /api/songs/:id/sections/:section/as-sung
 * The piano roll keeps the melody as written; the singer's phrasing (owner 2026-12-06: the stressed syllable gets the
 * length) changes only what is sent to the singer. The Studio's As sung view shows it.
 */
import type { SeqNote } from '../editor/sequencerModel';
import { defaultBrainClient } from './client';

export interface AsSungNote {
  /** Beats from the section start. */
  readonly start: number;
  readonly duration: number;
  readonly midi: number;
  readonly word: string;
  readonly phonemes: readonly string[];
}

export interface AsSung {
  /** Whether the song is phrased for the singer (songs made before the rule are sung as written). */
  readonly phrased: boolean;
  readonly notes: readonly AsSungNote[];
}

export function asSung(songId: string, section: string, signal?: AbortSignal): Promise<AsSung> {
  return defaultBrainClient.get<AsSung>(`/api/songs/${encodeURIComponent(songId)}/sections/${encodeURIComponent(section)}/as-sung`, { signal });
}

/** What the piano roll draws: the sung notes, and the written notes (section beats) they differ from, behind them. */
export function asSungView(written: readonly SeqNote[], sung: AsSung): { notes: SeqNote[]; ghosts: SeqNote[]; moved: number } {
  const notes: SeqNote[] = sung.notes.map((n) => ({ start: n.start, length: n.duration, pitch: n.midi, kind: 'note', label: n.word }));
  const same = (a: SeqNote, b: SeqNote) => Math.abs(a.start - b.start) < 1e-6 && Math.abs(a.length - b.length) < 1e-6 && a.pitch === b.pitch;
  const ghosts = written.filter((w) => !notes.some((n) => same(n, w)));
  return { notes, ghosts, moved: ghosts.length };
}
