// Notes drawn, moved and deleted on any melodic track (Plan 2 Task 2, 2026-12-14): the piano roll the lead vocal has,
// for every instrument part written as notes (Synths, Keys, Pad, PluckedSynths, Bass, Strings, Brass…). A note is
// identified by its start (beats from the section's start) and its pitch (the MIDI note stored in the song).
//
// An edit writes the section's part out as explicit bars first (`arrangement[section].overrides[track].bars`, notes
// keyed by beat, `type: 'note'`, absolute `note`: the shape the Synths parts use), so nothing it played changes, then
// changes the one note. A part written relative to the chords is written out as the playback engine resolves it
// (@casperaki/song-schema part-notes.ts partEventsOf).

import { normalizeBarBeatKey, parseSong, partEventsOf, partNoteMidi, PartNotesError, roundBeats, type PartEvent, type PlacedPartNote, type Song } from '@casperaki/song-schema';

import { laneFamilyOf } from '../selection/index.js';
import { TrackEditError } from './track-edits.js';

export { partNotesOf, type PartNote } from '@casperaki/song-schema';

const BEATS_PER_BAR = 4;
const EPS = 1e-6;

/** The part's notes with their events; a section the song does not have or a pattern that is not notes refused (400). */
function resolvedPart(song: Song, track: string, section: string): PlacedPartNote[] {
  try {
    return partEventsOf(song, track, section);
  } catch (err) {
    if (err instanceof PartNotesError) throw new TrackEditError(400, err.code, err.message);
    throw err;
  }
}

/** Refuses a track whose parts are not notes: drums, the vocal tracks, audio tracks, guitars (strums). */
function requireNoteTrack(song: Song, track: string): void {
  const def = song.instrumentDefinitions.find((d) => d.name === track);
  if (!def) throw new TrackEditError(400, 'unknown_track', `The song has no track ${track}.`);
  if (def.instrumentGroup === 'Vocal') throw new TrackEditError(400, 'not_notes', `${track} is a vocal track: its notes are changed in its own piano roll, where they carry words.`);
  const family = laneFamilyOf(track);
  if (family === 'drums') throw new TrackEditError(400, 'not_notes', 'Drums take drum hits, not notes.');
  if (family === 'guitar') throw new TrackEditError(400, 'not_notes', `${track} plays strummed chords, not notes.`);
  if (family === undefined) throw new TrackEditError(400, 'not_notes', `${track} plays audio, not notes.`);
}

/** Refuses a note that is not one: a pitch outside the MIDI notes, no length, a start before the section or an end
 *  after it. */
function requireNote(song: Song, section: string, n: { readonly start: number; readonly duration: number; readonly midi: number }): void {
  const seg = song.songStructure.find((s) => s.name === section);
  if (!seg) throw new TrackEditError(400, 'unknown_section', `The song has no section ${section}.`);
  if (!Number.isInteger(n.midi) || n.midi < 0 || n.midi > 127) throw new TrackEditError(400, 'bad_pitch', `${n.midi} is not a MIDI note (0 to 127).`);
  if (!Number.isFinite(n.start) || !Number.isFinite(n.duration) || !(n.duration > 0)) throw new TrackEditError(400, 'bad_note', `A note must start somewhere and last longer than nothing (start ${n.start}, length ${n.duration}).`);
  const bars = seg.bars.length;
  const beats = bars * BEATS_PER_BAR;
  if (n.start < -EPS) throw new TrackEditError(400, 'note_outside', `A note cannot start before ${section} (beat ${n.start}).`);
  if (n.start + n.duration > beats + EPS) {
    throw new TrackEditError(400, 'note_outside', `The note would end at beat ${roundBeats(n.start + n.duration)}, past the end of ${section}, which is ${bars} bars (${beats} beats) long.`);
  }
}

/** The song with `track`'s part in `section` set to `notes` (explicit bars of `note` events), the track switched on
 *  there. */
function withPart(song: Song, track: string, section: string, notes: readonly PlacedPartNote[]): Song {
  const seg = song.songStructure.find((s) => s.name === section)!;
  const bars: Record<string, PartEvent[]>[] = seg.bars.map(() => ({}));
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    // a note before the section (a pickup) stays in the first bar, under a negative beat
    const bar = Math.min(bars.length - 1, Math.max(0, Math.floor(roundBeats(n.start) / BEATS_PER_BAR)));
    const key = normalizeBarBeatKey(String(roundBeats(n.start - bar * BEATS_PER_BAR)));
    (bars[bar]![key] ??= []).push(n.event);
  }
  const payload = song.arrangement[section] ?? {};
  const was = (payload as { overrides?: Record<string, unknown> }).overrides?.[track] as Record<string, unknown> | undefined;
  // the pattern's own settings (a pentatonic scale for its scale notes) mean nothing to explicit notes
  const { scale: _scale, bars: _bars, ...rest } = was ?? {};
  return parseSong({
    ...song,
    arrangement: {
      ...song.arrangement,
      [section]: {
        ...payload,
        instruments: { ...((payload as { instruments?: Record<string, boolean> }).instruments ?? {}), [track]: true },
        overrides: { ...((payload as { overrides?: Record<string, unknown> }).overrides ?? {}), [track]: { ...rest, bars: bars.map((notes) => ({ notes })) } },
      },
    },
  });
}

const isAt = (p: PlacedPartNote, start: number, midi: number) => Math.abs(p.start - start) < EPS && partNoteMidi(p) === midi;

/**
 * The song with a note drawn on `track` in `section`: `start` beats from the section start, `duration` beats long, at
 * `midi` (the MIDI note stored in the song). The part is written out as explicit notes first, so every note it played
 * stays. Refused (400): a track whose parts are not notes, an unknown section, a note that is not one or leaves the
 * section, a note already there (same start and pitch).
 */
export function addPartNote(song: Song, edit: { readonly track: string; readonly section: string; readonly start: number; readonly duration: number; readonly midi: number }): Song {
  const { track, section, start, duration, midi } = edit;
  requireNoteTrack(song, track);
  requireNote(song, section, edit);
  const part = resolvedPart(song, track, section);
  if (part.some((p) => isAt(p, start, midi))) throw new TrackEditError(400, 'note_taken', `${track} already has a note at ${midi} starting at beat ${start} of ${section}.`);
  return withPart(song, track, section, [...part, { start, event: { type: 'note', note: midi, duration } }]);
}

/**
 * The song with notes of `track` in `section` taken out: the notes starting at `starts[i]` (beats from the section
 * start) at `midis[i]`. Refused (400): a track whose parts are not notes, an unknown section, lists of different
 * lengths or none, a start and pitch with no note.
 */
export function deletePartNotes(song: Song, edit: { readonly track: string; readonly section: string; readonly starts: readonly number[]; readonly midis: readonly number[] }): Song {
  const { track, section, starts, midis } = edit;
  requireNoteTrack(song, track);
  if (starts.length === 0) throw new TrackEditError(400, 'no_notes', 'No notes to delete.');
  if (starts.length !== midis.length) throw new TrackEditError(400, 'bad_notes', `Each note to delete needs a start and a pitch: there are ${starts.length} starts and ${midis.length} pitches, not as many of each.`);
  const part = resolvedPart(song, track, section);
  starts.forEach((start, i) => {
    if (!part.some((p) => isAt(p, start, midis[i]!))) throw new TrackEditError(400, 'no_note', `${section} has no ${track} note at ${midis[i]} starting at beat ${start}.`);
  });
  return withPart(song, track, section, part.filter((p) => !starts.some((start, i) => isAt(p, start, midis[i]!))));
}

/**
 * The song with the note of `track` starting at `start` (beats from the section start) at `midi` moved to `to`: its
 * new start, length and pitch (it keeps the rest of its event, a velocity). Refused (400): a track whose parts are not
 * notes, an unknown section, no such note, a new place that is not a note or leaves the section, or where a note is.
 */
export function movePartNote(
  song: Song,
  edit: { readonly track: string; readonly section: string; readonly start: number; readonly midi: number; readonly to: { readonly start: number; readonly duration: number; readonly midi: number } },
): Song {
  const { track, section, start, midi, to } = edit;
  requireNoteTrack(song, track);
  requireNote(song, section, to);
  const part = resolvedPart(song, track, section);
  const i = part.findIndex((p) => isAt(p, start, midi));
  if (i < 0) throw new TrackEditError(400, 'no_note', `${section} has no ${track} note at ${midi} starting at beat ${start}.`);
  if (part.some((p, k) => k !== i && isAt(p, to.start, to.midi))) throw new TrackEditError(400, 'note_taken', `${track} already has a note at ${to.midi} starting at beat ${to.start} of ${section}.`);
  const moved: PlacedPartNote = { start: to.start, event: { ...part[i]!.event, note: to.midi, duration: to.duration } };
  return withPart(song, track, section, part.map((p, k) => (k === i ? moved : p)));
}
