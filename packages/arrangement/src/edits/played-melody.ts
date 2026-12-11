// The lead melody played in from a MIDI keyboard (spec 2026-12-11-midi-keyboard-note-entry): the notes are recorded as
// the played melody (params.playedMelody) of every listed section, which is then that section's lead (vocals/index.ts),
// and the vocal tracks of those sections are regenerated from it.

import type { Song } from '@casperaki/song-schema';
import { SUNG_AS_PARAM, sungAsOf } from '@casperaki/song-schema/sung-melody';

import { segmentType } from '../arrangement-polish/segment-type.js';
import { lyricSlots } from '../vocals/lyric-lines.js';
import { PLAYED_MELODY_PARAM, playedMelodyOf, SUNG_MELODY_PARAM, sungMelodyOf, wordsOnNotes, type LaneSyllable } from '../vocals/sung-melody.js';
import { generatorParams, TrackEditError } from './track-edits.js';
import { LEAD_VOCAL_TRACK, spliceVocalSections } from './vocal-edits.js';

const BEATS_PER_BAR = 4;
const EPS = 1e-6;

export interface PlayedNote {
  /** Beats from the section start. */
  readonly start: number;
  readonly duration: number;
  readonly midi: number;
}

type LaneBars = NonNullable<NonNullable<Song['arrangement'][string]['overrides'][string]>['bars']>;

/** The lead lane's syllables in time order (each note's word and its phonemes); notes without a word give none. */
function laneSyllables(section: string, bars: LaneBars): LaneSyllable[] {
  const out: { start: number; syl: LaneSyllable }[] = [];
  bars.forEach((bar, barIndex) => {
    for (const [key, evs] of Object.entries(bar.notes ?? {})) {
      for (const ev of evs ?? []) {
        const e = ev as { type?: string; fullWord?: string; vocaloidPhonemes?: string[] };
        if (e.type !== 'vocalNote' || (e.fullWord === undefined && e.vocaloidPhonemes === undefined)) continue;
        if (!e.fullWord || !e.vocaloidPhonemes || e.vocaloidPhonemes.length === 0) {
          throw new Error(`${section} bar ${barIndex + 1} beat ${key}: a lead note with a word but no phonemes, or phonemes but no word`);
        }
        out.push({ start: barIndex * BEATS_PER_BAR + Number.parseFloat(key), syl: { fullWord: e.fullWord, vocaloidPhonemes: [...e.vocaloidPhonemes] } });
      }
    }
  });
  return out.sort((a, b) => a.start - b.start).map((o) => o.syl);
}

/**
 * The song with `notes` (beats from the section start) as the lead of every section in `sections`: recorded as their
 * played melody (their sung melody and what Sing sang there, sungAs, go), the vocal tracks and the parts that follow
 * the melody regenerated in those sections only. The first section's syllables go onto the new notes in order: spare
 * notes get none, extra syllables are dropped. Refused (400): no sections, an unknown section or one without a lead,
 * sections of different types or lengths, no notes, a note outside the section, a length not above 0, two notes that
 * overlap.
 */
export function setLeadMelody(working: Song, edit: { readonly sections: readonly string[]; readonly notes: readonly PlayedNote[] }): Song {
  const { sections, notes } = edit;
  if (sections.length === 0) throw new TrackEditError(400, 'no_sections', 'Choose at least one section to put the melody in.');
  if (new Set(sections).size !== sections.length) throw new TrackEditError(400, 'duplicate_section', `A section is listed twice: ${sections.join(', ')}.`);
  const leads = sections.map((name) => {
    const seg = working.songStructure.find((s) => s.name === name);
    if (!seg) throw new TrackEditError(400, 'unknown_section', `The song has no section ${name}.`);
    const bars = working.arrangement[name]?.overrides?.[LEAD_VOCAL_TRACK]?.bars;
    if (!bars || lyricSlots(bars).length === 0) throw new TrackEditError(400, 'no_lead', `${name} has no lead vocal to play a melody into.`);
    return { name, type: segmentType(name), length: seg.bars.length, bars };
  });
  const first = leads[0]!;
  const otherType = leads.find((l) => l.type !== first.type);
  if (otherType) throw new TrackEditError(400, 'mixed_types', `${first.name} and ${otherType.name} are different kinds of section: a melody goes into sections of one kind.`);
  const otherLength = leads.find((l) => l.length !== first.length);
  if (otherLength) throw new TrackEditError(400, 'different_lengths', `${first.name} has ${first.length} bars but ${otherLength.name} has ${otherLength.length}.`);

  if (notes.length === 0) throw new TrackEditError(400, 'no_notes', 'The melody has no notes.');
  const sectionBeats = first.length * BEATS_PER_BAR;
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  sorted.forEach((n, i) => {
    if (!Number.isFinite(n.start) || !Number.isFinite(n.duration) || !(n.duration > 0)) {
      throw new TrackEditError(400, 'bad_note', `A note at beat ${n.start} has a length of ${n.duration} beats: a note must last longer than nothing.`);
    }
    if (!Number.isInteger(n.midi) || n.midi < 0 || n.midi > 127) throw new TrackEditError(400, 'bad_note', `A note at beat ${n.start} has the pitch ${n.midi}, which is not a MIDI note (0 to 127).`);
    if (n.start < -EPS || n.start + n.duration > sectionBeats + EPS) {
      throw new TrackEditError(400, 'note_outside', `A note at beat ${n.start} lasting ${n.duration} beats falls outside the section (${sectionBeats} beats long).`);
    }
    const prev = sorted[i - 1];
    if (prev && n.start < prev.start + prev.duration - EPS) {
      throw new TrackEditError(400, 'notes_overlap', `The notes at beats ${prev.start} and ${n.start} overlap: the lead sings one note at a time.`);
    }
  });

  const played = wordsOnNotes(
    sorted.map(({ start, duration, midi }) => ({ start, duration, midi })),
    laneSyllables(first.name, first.bars),
  );
  const base = generatorParams(working);
  const names = new Set(sections);
  const inner: Record<string, unknown> = { ...(base.params ?? {}) };
  inner[PLAYED_MELODY_PARAM] = { ...playedMelodyOf(base.params), ...Object.fromEntries(sections.map((s) => [s, played])) };
  // A section has one lead: the sung melody of these sections goes, and so does what Sing sang there (sungAs).
  for (const [key, of] of [[SUNG_MELODY_PARAM, sungMelodyOf(base.params)], [SUNG_AS_PARAM, sungAsOf(base.params)]] as const) {
    const kept = Object.fromEntries(Object.entries(of).filter(([name]) => !names.has(name)));
    if (Object.keys(kept).length > 0) inner[key] = kept;
    else delete inner[key];
  }
  return spliceVocalSections(working, { ...base, params: inner }, (name) => names.has(name));
}
