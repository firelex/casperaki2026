// Write melody with the AI, and with a hum, on a song that exists (docs/superpowers/specs/2026-12-19-write-melody-three-ways-design.md).
//
// AI (approach 2, owner 2026-12-19): the song keeps its form; each chosen kind of section takes the AI's first section
// of that kind, cut or repeated at bar lines to each section's length: its chords (every track that follows the
// chords is made again over them, setSectionChords) and its vocal melody, stored as the AI wrote it (ai-melody.ts) and
// sung with the section's words recut onto its rhythm.
//
// Hum: the hummed 8 bars become the lead of every section of the kind, cut or repeated to its length; the chords stay.

import { beatsPerBar, FOUR_FOUR, pulsesPerBar, type Song, type TimeSignature } from '@casperaki/song-schema';
import { timeSignatureOf } from '@casperaki/song-schema/time-signature';
import { z } from 'zod';

import { segmentType } from '../arrangement-polish/segment-type.js';
import { AI_MELODY_PARAM, aiLinesFor, aiMelodyOf, wordsOnAiMelody, type AiSectionMelody } from '../vocals/ai-melody.js';
import { writtenLyricsOf } from '../vocals/written-lyrics.js';
import { refitLyrics, setLeadMelody, type PlayedNote } from './played-melody.js';
import { setSectionChords } from './section-chords.js';
import { generatorParams, TrackEditError } from './track-edits.js';
import { recordParams } from './vocal-edits.js';

const EPS = 1e-6;

const NoteSchema = z.object({ start: z.number().min(0), duration: z.number().positive(), midi: z.number().int().min(0).max(127) }).strict();
const sectionWith = (bar: z.ZodArray<z.ZodString>) => z.object({ chords: z.array(bar).min(1), vocal: z.array(NoteSchema).min(1) }).strict();
const resultWith = (section: ReturnType<typeof sectionWith>) => z.object({ types: z.array(z.string().min(1)).min(1), sections: z.record(z.string().min(1), section) }).strict();
const chordSymbol = z.string().min(1);
/** One of the AI's sections: its chords (one list of chords per bar, a chord a pulse of the song's metre: 4 in common
 *  time, 3 in three-four, 2 in six-eight) and its vocal notes (beats from its start). */
export function aiSectionSchema(ts: TimeSignature) {
  return sectionWith(z.array(chordSymbol).length(pulsesPerBar(ts)));
}
/** What the AI wrote for Write melody in a song of metre `ts`: the chosen kinds and, for each, the AI's section of that kind. */
export function aiMelodyResultSchema(ts: TimeSignature) {
  return resultWith(aiSectionSchema(ts));
}
/** An AI section's shape before the song is known (a request, a task's result): chords a bar are checked against the
 *  song's metre by applyAiMelody (aiSectionSchema). */
export const AiSectionSchema = sectionWith(z.array(chordSymbol).min(1));
export type AiSection = z.infer<typeof AiSectionSchema>;
/** What the AI wrote for Write melody, its shape before the song is known (aiMelodyResultSchema checks it for a song). */
export const AiMelodyResultSchema = resultWith(AiSectionSchema);
export type AiMelodyResult = z.infer<typeof AiMelodyResultSchema>;

type Note = z.infer<typeof NoteSchema>;

/** `notes` over `from` bars of the metre `ts` cut or repeated (from the start) to `bars` bars; a note crossing the end
 *  is cut there. */
export function tileNotes(ts: TimeSignature, notes: readonly Note[], from: number, bars: number): Note[] {
  const per = beatsPerBar(ts);
  const end = bars * per;
  const span = from * per;
  const out: Note[] = [];
  for (let offset = 0; offset < end - EPS; offset += span) {
    for (const n of notes) {
      const start = n.start + offset;
      if (start >= end - EPS || n.start >= span - EPS) continue;
      out.push({ start, duration: Math.min(n.duration, end - start, span - n.start), midi: n.midi });
    }
  }
  return out;
}

/** The AI's section fitted to a section of `bars` bars of the metre `ts`: longer, cut at its end; shorter, its bars
 *  again from its start. */
export function fitAiSection(ts: TimeSignature, s: AiSection, bars: number): { chords: string[][]; vocal: Note[] } {
  const from = s.chords.length;
  return { chords: Array.from({ length: bars }, (_, i) => [...s.chords[i % from]!]), vocal: tileNotes(ts, s.vocal, from, bars) };
}

const sectionsOfType = (song: Song, type: string) => song.songStructure.filter((s) => segmentType(s.name) === type);

/** The AI's melody and chords in every section of the chosen kinds (see the file's head). Every such section needs
 *  words (Write lyrics first): refused (400) naming one without. */
export function applyAiMelody(working: Song, raw: AiMelodyResult): Song {
  const ts = timeSignatureOf(working);
  const checked = aiMelodyResultSchema(ts).safeParse(raw);
  if (!checked.success) {
    throw new TrackEditError(400, 'bad_ai_section', `The AI's melody does not fit this ${ts} song (each bar takes ${pulsesPerBar(ts)} chords): ${checked.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  const ai = checked.data;
  const params = generatorParams(working);
  const written = writtenLyricsOf(params.params);
  let song = working;
  const stored: Record<string, AiSectionMelody> = { ...aiMelodyOf(params.params) };
  const sung: string[] = [];
  for (const type of ai.types) {
    const source = ai.sections[type];
    if (!source) throw new TrackEditError(400, 'no_ai_section', `The AI wrote no ${type}.`);
    const targets = sectionsOfType(working, type);
    if (targets.length === 0) throw new TrackEditError(400, 'not_sung', `The song has no ${type} section.`);
    // The chords: once for each length the kind's sections have.
    for (const bars of new Set(targets.map((s) => s.bars.length))) {
      song = setSectionChords(song, targets.filter((s) => s.bars.length === bars).map((s) => s.name), fitAiSection(ts, source, bars).chords);
    }
    // The melody: each section's words recut onto the AI's rhythm fitted to it.
    for (const seg of targets) {
      const lines = written[seg.name];
      if (!lines || lines.length === 0) throw new TrackEditError(400, 'no_words', `${seg.name} has no words for the AI's melody: write its lyrics first.`);
      const melody = { bars: seg.bars.length, notes: fitAiSection(ts, source, seg.bars.length).vocal };
      const filled = Array.from({ length: aiLinesFor(ts, melody.bars) }, (_, i) => lines[i % lines.length]!);
      const notes: PlayedNote[] = wordsOnAiMelody(ts, melody, filled, { bpm: working.bpm });
      song = setLeadMelody(song, { sections: [seg.name], notes });
      stored[seg.name] = melody;
      sung.push(seg.name);
    }
  }
  const now = generatorParams(song);
  song = recordParams(song, { ...now, params: { ...(now.params ?? {}), [AI_MELODY_PARAM]: stored } });
  return refitLyrics(song, sung).song;
}

/** A hummed melody is common time (the hum service counts bars of four beats): refused (400) for a song in three-four
 *  or six-eight, whose bars it would not fit. */
export function checkHumMetre(song: Song): void {
  const ts = timeSignatureOf(song);
  if (ts !== FOUR_FOUR) throw new TrackEditError(400, 'hum_metre', `A hummed melody is in ${FOUR_FOUR} (8 bars of four beats), but this song is in ${ts}. Hum a melody for a ${FOUR_FOUR} song.`);
}

/** The hummed melody (`notes` over `bars` bars, beats from its start) as the lead of every section of `type`, cut or
 *  repeated to each one's length; the words, where a section has them, are fitted onto its notes. The chords stay.
 *  Common-time songs only (checkHumMetre). */
export function applyHummedMelody(working: Song, type: string, hum: { readonly bars: number; readonly notes: readonly Note[] }): Song {
  checkHumMetre(working);
  const targets = sectionsOfType(working, type);
  if (targets.length === 0) throw new TrackEditError(400, 'not_sung', `The song has no ${type} section.`);
  if (hum.notes.length === 0) throw new TrackEditError(400, 'no_notes', 'The hummed melody has no notes.');
  const ts = timeSignatureOf(working);
  let song = working;
  for (const bars of new Set(targets.map((s) => s.bars.length))) {
    song = setLeadMelody(song, { sections: targets.filter((s) => s.bars.length === bars).map((s) => s.name), notes: tileNotes(ts, hum.notes, hum.bars, bars) });
  }
  const written = writtenLyricsOf(generatorParams(song).params);
  const worded = targets.map((s) => s.name).filter((name) => (written[name]?.length ?? 0) > 0);
  return worded.length > 0 ? refitLyrics(song, worded).song : song;
}
