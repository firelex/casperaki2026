// Chords for a section's lead melody (spec 2026-12-11-midi-keyboard-note-entry: a melody played in from a MIDI
// keyboard, then "Detect chords"): the hum chord fitter, which sees 8 bars at a time, run over the section window by
// window. It answers one chord list per bar for the chord editor, the two half-bar chords it picks (one when they agree).

import { hum, LEAD_VOCAL_TRACK, TrackEditError } from '@casperaki/arrangement';
import { parseKey } from '@casperaki/music-theory';
import type { Song } from '@casperaki/song-schema';

import { majorTonicOf, PHRASE_BARS, type BeatNote } from './fit.js';

const BEATS_PER_BAR = 4;

/**
 * The fitter's recommended chords for `melody` (beats from the section start) over a section of `bars` bars in `key`
 * ("C", "Am"): 8-bar windows in turn, a last shorter window fitted as that many bars. A minor key is fitted in its
 * relative major (as a recipe's chord loop is), and the chords are named in the song's key. A note belongs to the
 * window it starts in.
 */
export function sectionChords(melody: readonly BeatNote[], bars: number, key: string): string[][] {
  if (!Number.isInteger(bars) || bars < 1) throw new Error(`sectionChords: a section has at least one bar, got ${bars}`);
  const parsed = parseKey(key);
  const tonic = majorTonicOf({ tonic: parsed.tonic, scale: parsed.mode });
  const model = hum.loadChordFitModel();
  const out: string[][] = [];
  for (let first = 0; first < bars; first += PHRASE_BARS) {
    const windowBars = Math.min(PHRASE_BARS, bars - first);
    const start = first * BEATS_PER_BAR;
    const end = start + windowBars * BEATS_PER_BAR;
    const notes = melody.filter((n) => n.beat >= start && n.beat < end).map((n) => ({ ...n, beat: n.beat - start }));
    const best = hum.harmonize(notes, windowBars, tonic, model.prior, model.known, model.params).alternatives[0]!;
    for (let b = 0; b < windowBars; b++) {
      const [a, c] = [best.slots[b * 2]!, best.slots[b * 2 + 1]!].map((id) => hum.chordSymbol(hum.chordFromId(id), tonic));
      out.push(a === c ? [a!] : [a!, c!]);
    }
  }
  return out;
}

/** The lead's notes in a section, beats from the section start, in time order. Refused (400) when the section has none. */
export function leadMelodyOf(song: Song, section: string): BeatNote[] {
  if (!song.songStructure.some((s) => s.name === section)) throw new TrackEditError(400, 'unknown_section', `The song has no section ${section}.`);
  const bars = song.arrangement[section]?.overrides?.[LEAD_VOCAL_TRACK]?.bars ?? [];
  const notes = bars
    .flatMap((bar, i) =>
      Object.entries(bar.notes ?? {}).flatMap(([at, evs]) =>
        (evs ?? [])
          .filter((e) => (e as { type?: string }).type === 'vocalNote')
          .map((e) => {
            const n = e as { note?: number; duration?: number };
            if (typeof n.note !== 'number' || typeof n.duration !== 'number') throw new Error(`${section} bar ${i + 1} beat ${at}: a lead note without a pitch or a length`);
            return { beat: i * BEATS_PER_BAR + Number.parseFloat(at), midi: n.note, duration: n.duration };
          }),
      ),
    )
    .sort((a, b) => a.beat - b.beat);
  if (notes.length === 0) throw new TrackEditError(400, 'no_lead', `${section} has no lead melody to find chords for.`);
  return notes;
}
