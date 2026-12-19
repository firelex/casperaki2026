// The lead melody played in from a MIDI keyboard (spec 2026-12-11-midi-keyboard-note-entry): the notes are recorded as
// the played melody (params.playedMelody) of every listed section, which is then that section's lead (vocals/index.ts),
// and the vocal tracks of those sections are regenerated from it.

import { beatsPerBar, type Song } from '@casperaki/song-schema';
import { SUNG_AS_PARAM, sungAsOf } from '@casperaki/song-schema/sung-melody';

import { segmentType } from '../arrangement-polish/segment-type.js';
import { lyricSlots } from '../vocals/lyric-lines.js';
import { PLAYED_MELODY_PARAM, playedMelodyOf, SUNG_MELODY_PARAM, sungMelodyOf, wordsOnNotes } from '../vocals/sung-melody.js';
import { syllablesForNotes, writtenLyricsOf } from '../vocals/written-lyrics.js';
import { generatorParams, TrackEditError } from './track-edits.js';
import { LEAD_VOCAL_TRACK, spliceVocalSections, sungSections } from './vocal-edits.js';
import { timeSignatureOf } from '@casperaki/song-schema/time-signature';

const EPS = 1e-6;

export interface PlayedNote {
  /** Beats from the section start. */
  readonly start: number;
  readonly duration: number;
  readonly midi: number;
}

/**
 * The song with `notes` (beats from the section start) as the lead of every section in `sections`: recorded as their
 * played melody (their sung melody and what Sing sang there, sungAs, go), the vocal tracks and the parts that follow
 * the melody regenerated in those sections only. The notes have no words (owner 2026-12-11: words go onto them only
 * through Refit lyrics, refitLyrics); the recorded lyrics and recut rhythms stay exactly as they were. Refused (400): no sections, an unknown section or one without a lead,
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
    if (!bars || lyricSlots(bars, timeSignatureOf(working)).length === 0) throw new TrackEditError(400, 'no_lead', `${name} has no lead vocal to play a melody into.`);
    return { name, type: segmentType(name), length: seg.bars.length, bars };
  });
  const first = leads[0]!;
  const otherType = leads.find((l) => l.type !== first.type);
  if (otherType) throw new TrackEditError(400, 'mixed_types', `${first.name} and ${otherType.name} are different kinds of section: a melody goes into sections of one kind.`);
  const otherLength = leads.find((l) => l.length !== first.length);
  if (otherLength) throw new TrackEditError(400, 'different_lengths', `${first.name} has ${first.length} bars but ${otherLength.name} has ${otherLength.length}.`);

  if (notes.length === 0) throw new TrackEditError(400, 'no_notes', 'The melody has no notes.');
  const sectionBeats = first.length * beatsPerBar(timeSignatureOf(working));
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

  const played = sorted.map(({ start, duration, midi }) => ({ start, duration, midi }));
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

/**
 * Refit lyrics (owner 2026-12-11: words go onto a played melody only when the user asks): each section's own lyrics
 * (its recorded lyric lines, else the words its lead sings now) split into syllables the way the written-lyrics path
 * splits them for that many notes (syllablesForNotes, sung short forms included), put onto the played notes of every
 * listed section in order. Spare notes get none; `dropped` is how many syllables were left over and `spare` how many
 * notes got no syllable (each the most of any section), for the editor to say so. What Sing sang there (sungAs) goes, the recorded lyrics stay. Refused (400): no sections, a section without
 * a played melody, a section without words to fit (named).
 */
export function refitLyrics(working: Song, sections: readonly string[]): { song: Song; dropped: number; spare: number } {
  if (sections.length === 0) throw new TrackEditError(400, 'no_sections', 'Choose at least one section to refit the lyrics of.');
  const base = generatorParams(working);
  const played = playedMelodyOf(base.params);
  const notPlayed = sections.filter((s) => !(s in played));
  if (notPlayed.length) throw new TrackEditError(400, 'not_played', `${notPlayed.join(', ')} ${notPlayed.length === 1 ? 'has' : 'have'} no melody played in, so there are no played notes to fit the lyrics onto.`);
  // Each section takes its own words (review 2026-12-11: a verse has words of its own, OWN_WORDS_TYPES; choruses record
  // the same words, so they still share): its recorded lyric lines, else the words its lead sings now.
  const sung = sungSections(working);
  const linesOf = Object.fromEntries(
    sections.map((name) => [name, writtenLyricsOf(base.params)[name] ?? (sung.find((s) => s.name === name)?.words ?? []).filter((w) => w.trim())]),
  );
  const wordless = sections.filter((name) => linesOf[name]!.length === 0);
  if (wordless.length) throw new TrackEditError(400, 'no_lyrics', `Write lyrics first: ${wordless.join(', ')} ${wordless.length === 1 ? 'has' : 'have'} no words to fit onto the notes.`);
  let dropped = 0;
  let spare = 0;
  const refitted = Object.fromEntries(
    sections.map((name) => {
      const notes = played[name]!;
      const syllables = syllablesForNotes(linesOf[name]!, notes.length);
      dropped = Math.max(dropped, syllables.length - notes.length);
      spare = Math.max(spare, notes.length - syllables.length);
      return [name, wordsOnNotes(notes, syllables)];
    }),
  );
  const names = new Set(sections);
  const inner: Record<string, unknown> = { ...(base.params ?? {}), [PLAYED_MELODY_PARAM]: { ...played, ...refitted } };
  const as = Object.fromEntries(Object.entries(sungAsOf(base.params)).filter(([name]) => !names.has(name)));
  if (Object.keys(as).length > 0) inner[SUNG_AS_PARAM] = as;
  else delete inner[SUNG_AS_PARAM];
  return { song: spliceVocalSections(working, { ...base, params: inner }, (name) => names.has(name)), dropped, spare };
}
