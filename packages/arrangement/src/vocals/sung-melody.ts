// The sung melody: the lead vocal of some sections as it was actually sung and transcribed back (the "Sing" task,
// docs/superpowers/specs/2026-11-25-sing-and-transcribe-design.md). Recorded in the generator block as
// `params.sungMelody` (section name → notes); `writeVocals` puts those notes (and words) on the lead in place of
// the borrowed melody's, the chords staying the precedent's. Notes are in the lane's register, as the melody bank
// writes them.

import { MidiNoteSchema, BarBeatSchema, beatsPerBar, FOUR_FOUR, type TimeSignature } from '@casperaki/song-schema';

import type { VocalBarsLike } from './lyric-lines.js';
import { buildVocalScaffolding } from './scaffolding.js';
import { applyLyricsToSegments, type PhrasePlanLine, type SyllableToken } from './syllabify.js';
import { beatKeyIn } from './written-lyrics.js';
import type { VocalBar, VocalNoteEvent, VocalSegment } from './types.js';

// The schema of the sung melody lives in @casperaki/song-schema/sung-melody (browser-safe: the web's Add vocal effect
// menu reads the sung lines too); re-exported here, where it always was.
export { PLAYED_MELODY_PARAM, playedMelodyOf, SUNG_MELODY_PARAM, SungMelodySchema, SungNoteSchema, sungMelodyOf, type SungMelody, type SungNote } from '@casperaki/song-schema/sung-melody';
import type { SungNote } from '@casperaki/song-schema/sung-melody';
import { barAndBeat } from '@casperaki/song-schema/pickup';

const EPS = 1e-6;

/** The segment with its vocal notes replaced by the sung notes, in common-time bars (attachSungMelodyIn). */
export function attachSungMelody(segment: VocalSegment, notes: readonly SungNote[]): VocalSegment {
  return attachSungMelodyIn(FOUR_FOUR, segment, notes);
}

/** The segment with its vocal notes replaced by the sung notes, in bars of the metre `ts` (an error when a note falls
 *  outside the section). */
export function attachSungMelodyIn(ts: TimeSignature, segment: VocalSegment, notes: readonly SungNote[]): VocalSegment {
  const bars: VocalBar[] = segment.bars.map(() => ({ notes: {} }));
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  sorted.forEach((n, i) => {
    const bar = bars[barAndBeat(n.start, ts).bar];
    if (!bar) throw new Error(`sung melody for ${segment.segmentName}: a note at beat ${n.start} falls outside the section`);
    const sectionBeats = segment.bars.length * beatsPerBar(ts);
    if (n.start + n.duration > sectionBeats + EPS) {
      throw new Error(
        `sung melody for ${segment.segmentName}: a note at beat ${n.start} lasting ${n.duration} beats runs past the section end (beat ${sectionBeats})`,
      );
    }
    const next = sorted[i + 1];
    const endOfPhrase = next === undefined || next.start - (n.start + n.duration) >= 1 - EPS;
    const ev: VocalNoteEvent = {
      type: 'vocalNote',
      note: MidiNoteSchema.parse(n.midi),
      duration: n.duration,
      ...(n.word !== undefined && { fullWord: n.word, vocaloidPhonemes: [...n.phonemes!] }),
      ...(endOfPhrase ? { endOfPhrase: true } : {}),
    };
    (bar.notes[BarBeatSchema.parse(beatKeyIn(ts, n.start))] ??= []).push(ev);
  });
  return { ...segment, bars };
}

/** The generator's lyric lines are 4 bars long (scaffolding.ts). */
const BARS_PER_LINE = 4;

/**
 * Pitch-only notes (a recording transcribed without written lyrics: beats from the section start, lane register) with
 * the words the section's Vocal lane has now (`laneBars`), attached with `applyLyricsToSegments` over
 * `buildVocalScaffolding`: per 4-bar line, one syllable per note in order, the line's syllables cycled when the notes
 * outnumber them (and only the first ones used when they are fewer). A lane without words (lyrics not written yet)
 * leaves the notes without words. Errors name the section: a note outside it, two notes starting together, a lane note
 * with a word but no phonemes (or the reverse), notes in a 4-bar line where a lane with words has none.
 */
export function laneWordsOn(section: string, laneBars: VocalBarsLike, notes: readonly { start: number; duration: number; midi: number }[]): SungNote[] {
  return laneWordsOnIn(FOUR_FOUR, section, laneBars, notes);
}

/** laneWordsOn for a section in bars of the metre `ts` (its words cut into lines of BARS_PER_LINE bars as in common
 *  time: buildVocalScaffolding's lines are counted in bars). */
export function laneWordsOnIn(ts: TimeSignature, section: string, laneBars: VocalBarsLike, notes: readonly { start: number; duration: number; midi: number }[]): SungNote[] {
  const per = beatsPerBar(ts);
  // The lane's syllables, per 4-bar line, in order.
  const laneLines: SyllableToken[][] = [];
  laneBars.forEach((bar, barIndex) => {
    const keys = Object.keys(bar.notes ?? {}).sort((a, b) => Number.parseFloat(a) - Number.parseFloat(b));
    for (const key of keys) {
      for (const ev of bar.notes?.[key] ?? []) {
        const e = ev as { type?: string; fullWord?: string; vocaloidPhonemes?: string[] };
        if (e.type !== 'vocalNote') continue;
        // A note before lyrics are written has neither.
        if (e.fullWord === undefined && e.vocaloidPhonemes === undefined) continue;
        if (!e.fullWord || !e.vocaloidPhonemes || e.vocaloidPhonemes.length === 0) {
          throw new Error(`${section} bar ${barIndex + 1} beat ${key}: a Vocal lane note with a word but no phonemes, or phonemes but no word`);
        }
        (laneLines[Math.floor(barIndex / BARS_PER_LINE)] ??= []).push({ fullWord: e.fullWord, vocaloidPhonemes: [...e.vocaloidPhonemes] });
      }
    }
  });
  // The notes as a vocal segment without words.
  const bars: VocalBar[] = laneBars.map(() => ({ notes: {} }));
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  sorted.forEach((n, i) => {
    const bar = bars[barAndBeat(n.start, ts).bar];
    if (!bar) throw new Error(`${section}: a note at beat ${n.start} falls outside the section`);
    if (i > 0 && Math.abs(sorted[i - 1]!.start - n.start) < EPS) throw new Error(`${section}: two notes start at beat ${n.start}`);
    (bar.notes[BarBeatSchema.parse(beatKeyIn(ts, n.start))] ??= []).push({ type: 'vocalNote', note: MidiNoteSchema.parse(n.midi), duration: n.duration });
  });
  const segment: VocalSegment = { segmentName: section, bars };
  const scaffolding = buildVocalScaffolding({ segments: [segment] }, ts);
  const anyWords = laneLines.find((l) => l !== undefined && l.length > 0);
  // Lyrics not written yet: the notes stay without words.
  if (!anyWords) return [...notes].sort((a, b) => a.start - b.start).map((n) => ({ start: n.start, duration: n.duration, midi: MidiNoteSchema.parse(n.midi) }));
  const lines: PhrasePlanLine[] = scaffolding[0]!.lines.map((line, l) => {
    const words = laneLines[l] ?? [];
    if (line.length > 0 && words.length === 0) {
      throw new Error(`${section} bars ${l * BARS_PER_LINE + 1}-${(l + 1) * BARS_PER_LINE}: the recording has notes where the Vocal lane has no words`);
    }
    // A line without notes takes no words; the attach asks every line for some, so it is handed the lane's first.
    return { phrase: [], syllables: line.length > 0 ? words : anyWords };
  });
  const attached = applyLyricsToSegments({ segments: [segment] }, scaffolding, { segments: [{ lines }] }).result.segments[0]!;
  const out: SungNote[] = [];
  attached.bars.forEach((bar, barIndex) => {
    for (const [key, evs] of Object.entries(bar.notes)) {
      for (const ev of evs ?? []) {
        if (ev.type !== 'vocalNote') continue;
        if (!ev.fullWord || !ev.vocaloidPhonemes) throw new Error(`${section}: a note at bar ${barIndex + 1} beat ${key} got no word`);
        if (ev.duration === undefined) throw new Error(`${section}: a note at bar ${barIndex + 1} beat ${key} lost its duration`);
        out.push({ start: barIndex * per + Number.parseFloat(key), duration: ev.duration, midi: MidiNoteSchema.parse(ev.note), word: ev.fullWord, phonemes: [...ev.vocaloidPhonemes] });
      }
    }
  });
  return out.sort((a, b) => a.start - b.start);
}

/** A syllable as the lead lane stores it ("Hel-", its phonemes). */
export interface LaneSyllable {
  readonly fullWord: string;
  readonly vocaloidPhonemes: readonly string[];
}

/**
 * The notes (time order) with these syllables put on them in order, one per note (a played melody, spec
 * 2026-12-11-midi-keyboard-note-entry): spare notes get no word, syllables beyond the last note are dropped. Any word
 * the notes had goes.
 */
export function wordsOnNotes(notes: readonly SungNote[], syllables: readonly LaneSyllable[]): SungNote[] {
  return [...notes]
    .sort((a, b) => a.start - b.start)
    .map(({ start, duration, midi }, i) => {
      const s = syllables[i];
      return s ? { start, duration, midi, word: s.fullWord, phonemes: [...s.vocaloidPhonemes] } : { start, duration, midi };
    });
}
