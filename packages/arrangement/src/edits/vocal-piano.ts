// A sung part played on a piano, for previews: the playback engine does not
// sing yet, so the preview window plays the melody (one note per syllable,
// same pitch and length) on an acoustic piano instead.

import { aceInstrumentOfTrack, beatsPerBar, FOUR_FOUR, isTakeFresh, leadSungNotes, parseSong, pulsesPerBar, staleLines, STAND_IN_PIANO_TRACK, SUNG_TAKE_KINDS, TIME_SIGNATURES, timeSignatureOf, type AIArtifact, type Song, type TimeSignature } from '@casperaki/song-schema';

import { loadValidatedCatalog, type ValidatedCatalogEntry } from '../catalog/validated-catalog.js';
import { instrumentDefinitionFromCatalog } from '../orchestrate/index.js';
import { publicNameOf } from '../catalog/public-names.js';
import { emptySong } from './empty-song.js';
import { TrackEditError } from './track-edits.js';
import { LEAD_VOCAL_TRACK } from './vocal-edits.js';

const PIANO = 'keysAcousticPiano';
const LANE = 'Keys';

/** The piano previews play on: a plain concert grand (owner 2026-11-29: "pick a different piano sound - something
 *  less synthesizer-y"; the styles' first acoustic piano was an upright). Kontakt Ascend's "Basic Concert D". */
export const LEARN_PIANO_ID = '3bfd84c45f983872';

/** The concert grand previews play on (sung melodies, and every part in Learn). Throws when the library lacks it. */
export function previewPiano(): ValidatedCatalogEntry {
  const piano = loadValidatedCatalog().entries.find((e) => e.id === LEARN_PIANO_ID);
  if (!piano || piano.lowLevel !== PIANO) throw new Error(`previewPiano: the library has no concert grand ${LEARN_PIANO_ID}`);
  return piano;
}

/**
 * `song` (a preview song holding only the sung track `track`) with that track
 * turned into a piano track named "Keys" playing the melody's notes.
 */
export function vocalAsPiano(song: Song, track: string): { song: Song; piano: ValidatedCatalogEntry } {
  if (song.instrumentDefinitions.length !== 1 || song.instrumentDefinitions[0]!.name !== track) {
    throw new TrackEditError(400, 'not_a_preview', `Send a preview song holding only the track "${track}".`);
  }
  const piano = previewPiano();
  let notes = 0;
  const arrangement: Song['arrangement'] = {};
  for (const [name, payload] of Object.entries(song.arrangement)) {
    const part = payload.overrides?.[track];
    const bars = (part?.bars ?? []).map((bar) => ({
      notes: Object.fromEntries(
        Object.entries(bar.notes ?? {}).map(([beat, events]) => [
          beat,
          (events ?? []).map((e) => {
            const ev = e as { type: string; note: unknown; duration: number };
            if (ev.type !== 'vocalNote' || typeof ev.note !== 'number') {
              throw new TrackEditError(400, 'not_sung', `${track} in ${name} holds a "${ev.type}" event, not sung notes.`);
            }
            notes++;
            return { type: 'note', note: ev.note, duration: ev.duration };
          }),
        ]),
      ),
    }));
    arrangement[name] = {
      ...payload,
      instruments: { [LANE]: Boolean(part) },
      overrides: part ? { [LANE]: { ...part, bars } } : {},
      signalProcessors: {},
      fills: {},
      mutes: {},
      transitions: {},
    } as typeof payload;
  }
  if (notes === 0) throw new TrackEditError(400, 'no_notes', `${track} has no sung notes here.`);
  const out = parseSong({ ...song, arrangement, instrumentDefinitions: [instrumentDefinitionFromCatalog(LANE, piano)] });
  return { song: out, piano };
}

/**
 * Whether a section's lead is voiced: a sung lead take that still fits the section (muted too: the user chose that
 * silence), or a rap over it (sung takes are muted under a rap). A stale take is not heard, so it does not count.
 */
function leadVoiced(song: Song, segment: string): boolean {
  return song.aiArtifacts.some((a) => {
    const at = a.attachedTo;
    if (at.scope !== 'segment' || at.segment !== segment || at.instrument === undefined) return false;
    if (at.instrument === LEAD_VOCAL_TRACK && (SUNG_TAKE_KINDS as readonly string[]).includes(a.kind)) return isTakeFresh(song, a);
    return aceInstrumentOfTrack(at.instrument) === 'rap';
  });
}

/**
 * The lead notes of a voiced section that the stand-in piano plays: those of its sung take's out-of-date lines
 * (docs/superpowers/specs/2026-12-11-line-takes-design.md), as positions in the lane's notes in time order (the order the
 * lines group the notes as sung); empty when the section's take has no recorded lines or none is out of date. A rap over
 * the section leaves the piano silent.
 */
function staleLineNotes(song: Song, segment: string): Set<number> {
  const instrumentAt = (a: AIArtifact) => (a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment ? a.attachedTo.instrument : undefined);
  if (song.aiArtifacts.some((a) => { const i = instrumentAt(a); return i !== undefined && aceInstrumentOfTrack(i) === 'rap'; })) return new Set();
  const withLines = song.aiArtifacts.filter((a) => instrumentAt(a) === LEAD_VOCAL_TRACK && a.lines !== undefined && isTakeFresh(song, a));
  if (withLines.length === 0) return new Set();
  if (withLines.length > 1) throw new Error(`wordlessMelodyAsPiano: ${segment} has ${withLines.length} fresh lead takes with lines (${withLines.map((t) => t.id).join(', ')}); want at most one`);
  const { stale } = staleLines(song, withLines[0]!);
  const notes = leadSungNotes(song, segment).notes;
  const out = new Set<number>();
  notes.forEach((n, i) => {
    if (stale.some((l) => n.start >= l.startBeat - 1e-6 && n.start < l.endBeat - 1e-6)) out.add(i);
  });
  return out;
}

// The stand-in piano plays on its own track, STAND_IN_PIANO_TRACK (song-schema: its own mixer strip and fader,
// starting 6 dB up), so the lead's mute, solo and level stay the sung take's.
/** The stand-in's notes play this firmly (MIDI velocity): a lead is not softer between the beats, as the engine plays
 *  other parts' notes by their position in the bar (0.5-0.8 of full, up to 9 dB down; owner 2026-12-08: "audible now,
 *  but barely so"). */
export const STAND_IN_VELOCITY = 115;

/**
 * The song as playback plays it before its melody is sung (owner 2026-11-28: the piano the detail view plays the vocal
 * on, "over the song with the rest of the instruments"; 2026-12-07: also once the lyrics are written, until it is sung):
 * a track `STAND_IN_PIANO_TRACK` on `previewPiano` plays the lead's notes in every section whose lead is not voiced (no
 * sung take that still fits, no rap), and the notes of the out-of-date lines of a fresh take with recorded lines
 * (staleLineNotes), at `STAND_IN_VELOCITY`; everything else as it is. `song` itself when no section's lead needs the
 * piano.
 */
export function wordlessMelodyAsPiano(song: Song): Song {
  if (!song.instrumentDefinitions.some((d) => d.name === LEAD_VOCAL_TRACK)) return song;
  if (song.instrumentDefinitions.some((d) => d.name === STAND_IN_PIANO_TRACK)) {
    throw new Error(`wordlessMelodyAsPiano: the song already has a track named "${STAND_IN_PIANO_TRACK}"`);
  }
  const hasNotes = (bars: readonly { notes?: Record<string, readonly unknown[] | undefined> }[]) =>
    bars.some((bar) => Object.values(bar.notes ?? {}).some((evs) => (evs ?? []).some((e) => (e as { type: string }).type === 'vocalNote')));
  const unsung = new Set(
    Object.entries(song.arrangement)
      .filter(([name, payload]) => hasNotes(payload.overrides?.[LEAD_VOCAL_TRACK]?.bars ?? []) && !leadVoiced(song, name))
      .map(([name]) => name),
  );
  // Sections whose take is fresh but has out-of-date lines: the piano plays those lines' notes only.
  const partly = new Map<string, Set<number>>();
  for (const [name, payload] of Object.entries(song.arrangement)) {
    if (unsung.has(name) || !hasNotes(payload.overrides?.[LEAD_VOCAL_TRACK]?.bars ?? [])) continue;
    const notes = staleLineNotes(song, name);
    if (notes.size > 0) partly.set(name, notes);
  }
  if (unsung.size === 0 && partly.size === 0) return song;
  const piano = previewPiano();
  const arrangement: Song['arrangement'] = {};
  for (const [name, payload] of Object.entries(song.arrangement)) {
    const part = payload.overrides?.[LEAD_VOCAL_TRACK];
    const only = partly.get(name);
    if (!part || (!unsung.has(name) && only === undefined)) {
      arrangement[name] = { ...payload, instruments: { ...payload.instruments, [STAND_IN_PIANO_TRACK]: false } } as typeof payload;
      continue;
    }
    // Each lead note's position in the lane's notes in time order (as sung-lines numbers them), for `only`.
    const order = new Map<unknown, number>();
    if (only !== undefined) {
      const per = beatsPerBar(timeSignatureOf(song));
      (part.bars ?? [])
        .flatMap((bar, bi) => Object.entries(bar.notes ?? {}).flatMap(([beat, events]) => (events ?? []).filter((e) => (e as { type: string }).type === 'vocalNote').map((e) => ({ start: bi * per + Number.parseFloat(beat), e }))))
        .sort((a, b) => a.start - b.start)
        .forEach(({ e }, i) => order.set(e, i));
    }
    const bars = (part.bars ?? []).map((bar) => ({
      notes: Object.fromEntries(
        Object.entries(bar.notes ?? {}).map(([beat, events]) => [
          beat,
          (events ?? []).flatMap((e) => {
            const ev = e as { type: string; note: unknown; duration: number };
            if (ev.type !== 'vocalNote' || typeof ev.note !== 'number') return [];
            if (only !== undefined && !only.has(order.get(e)!)) return [];
            return [{ type: 'note' as const, note: ev.note, duration: ev.duration, velocity: STAND_IN_VELOCITY }];
          }),
        ]),
      ),
    }));
    arrangement[name] = {
      ...payload,
      instruments: { ...payload.instruments, [STAND_IN_PIANO_TRACK]: true },
      overrides: { ...payload.overrides, [STAND_IN_PIANO_TRACK]: { bars } },
    } as unknown as typeof payload; // parseSong below checks it
  }
  const instrumentDefinitions = [...song.instrumentDefinitions, instrumentDefinitionFromCatalog(STAND_IN_PIANO_TRACK, piano)];
  return parseSong({ ...song, arrangement, instrumentDefinitions });
}

/**
 * `song` (a preview song of one section) playing these notes on the concert grand and nothing else: Learn plays every
 * part on a piano (owner 2026-11-29: "Always a grand piano"). The notes are the ones the engine plays for the part
 * (beats from the section's start), placed in the bars of the song's metre.
 */
export function notesAsPiano(song: Song, notes: readonly { pitch: number; start: number; length: number; velocity?: number }[]): { song: Song; piano: ValidatedCatalogEntry } {
  if (song.songStructure.length !== 1) throw new TrackEditError(400, 'not_a_preview', 'Send a preview song of one section.');
  if (notes.length === 0) throw new TrackEditError(400, 'no_notes', 'There are no notes to play.');
  const seg = song.songStructure[0]!;
  const per = beatsPerBar(timeSignatureOf(song));
  const bars = seg.bars.map(() => ({ notes: {} as Record<string, { type: 'note'; note: number; duration: number; velocity?: number }[]> }));
  for (const n of notes) {
    const bar = Math.floor(n.start / per + 1e-9);
    if (bar < 0 || bar >= bars.length) throw new TrackEditError(400, 'outside', `A note at beat ${n.start} lies outside the section's ${bars.length} bars.`);
    const beat = Math.round((n.start - bar * per) * 1e6) / 1e6;
    const key = Number.isInteger(beat) ? beat.toFixed(1) : String(beat);
    (bars[bar]!.notes[key] ??= []).push({ type: 'note', note: n.pitch, duration: n.length, ...(n.velocity === undefined ? {} : { velocity: n.velocity }) });
  }
  const piano = previewPiano();
  const payload = song.arrangement[seg.name];
  if (!payload) throw new TrackEditError(400, 'no_section', `The preview song has no arrangement for ${seg.name}.`);
  const out = parseSong({
    ...song,
    arrangement: { [seg.name]: { ...payload, instruments: { [LANE]: true }, overrides: { [LANE]: { bars } }, signalProcessors: {}, fills: {}, mutes: {}, transitions: {} } },
    instrumentDefinitions: [instrumentDefinitionFromCatalog(LANE, piano)],
  });
  return { song: out, piano };
}

/** The loudness of a piano-school note by its dynamic (MIDI velocity); a note under no dynamic plays at 75. */
export const SCHOOL_VELOCITY = { p: 50, f: 100, none: 75 } as const;
const LOWEST_PIANO_KEY = 21;
const HIGHEST_PIANO_KEY = 108;
/** The longest exercise, in beats: 64 bars of common time. */
const MAX_EXERCISE_BARS = 64;
export const MAX_EXERCISE_BEATS = MAX_EXERCISE_BARS * beatsPerBar(FOUR_FOUR);
/** The school's meter (beats a bar) as the song's time signature. */
const THREE_FOUR = TIME_SIGNATURES.find((ts) => beatsPerBar(ts) === 3 && pulsesPerBar(ts) === 3);
if (THREE_FOUR === undefined) throw new Error('vocal-piano: the time signatures have no metre of three quarter-note pulses a bar');
const METRE_OF_METER: Readonly<Record<3 | 4, TimeSignature>> = { 3: THREE_FOUR, 4: FOUR_FOUR };

export interface PianoExerciseNote {
  readonly pitch: number;
  /** Beats from the exercise's start. */
  readonly start: number;
  /** Beats. */
  readonly length: number;
  /** A dynamic on a note applies from it onward (to later notes of either hand) until the next one. */
  readonly dynamic?: 'p' | 'f';
}

/**
 * A piano-school exercise as a song of its own: one track, the concert grand, playing the exercise's notes at their
 * dynamics' velocities (p 50, f 100, none 75). The song is in the exercise's meter (3 beats a bar: a three-four song), long
 * enough for its notes in whole bars; the page loops and clicks by the meter.
 * Throws, naming the field, for anything that cannot be played.
 */
export function pianoExerciseSong(o: { bpm: number; meter: 3 | 4; notes: readonly PianoExerciseNote[] }): { song: Song; pianoName: string } {
  if (!Number.isFinite(o.bpm) || o.bpm <= 0) throw new TrackEditError(400, 'invalid_bpm', `bpm must be a positive number, got ${o.bpm}.`);
  if (o.meter !== 3 && o.meter !== 4) throw new TrackEditError(400, 'invalid_meter', `meter must be 3 or 4 beats per bar, got ${o.meter}.`);
  if (o.notes.length === 0) throw new TrackEditError(400, 'no_notes', 'notes is empty: there is nothing to play.');
  const ts = METRE_OF_METER[o.meter];
  // the cap in bars only where the bars are common time's (256 beats are no whole number of three-beat bars)
  const cap = ts === FOUR_FOUR ? `${MAX_EXERCISE_BARS} bars (${MAX_EXERCISE_BEATS} beats)` : `${MAX_EXERCISE_BEATS} beats`;
  let end = 0;
  o.notes.forEach((n, i) => {
    if (!Number.isInteger(n.pitch) || n.pitch < LOWEST_PIANO_KEY || n.pitch > HIGHEST_PIANO_KEY)
      throw new TrackEditError(400, 'invalid_pitch', `notes[${i}].pitch ${n.pitch} is not a piano key (${LOWEST_PIANO_KEY}-${HIGHEST_PIANO_KEY}).`);
    if (!Number.isFinite(n.start) || n.start < 0) throw new TrackEditError(400, 'invalid_start', `notes[${i}].start must be 0 or more beats, got ${n.start}.`);
    if (!Number.isFinite(n.length) || n.length <= 0) throw new TrackEditError(400, 'invalid_length', `notes[${i}].length must be more than 0 beats, got ${n.length}.`);
    if (n.dynamic !== undefined && n.dynamic !== 'p' && n.dynamic !== 'f') throw new TrackEditError(400, 'invalid_dynamic', `notes[${i}].dynamic must be "p" or "f", got ${String(n.dynamic)}.`);
    end = Math.max(end, n.start + n.length);
    if (n.start + n.length > MAX_EXERCISE_BEATS)
      throw new TrackEditError(400, 'too_long', `notes[${i}] ends at beat ${n.start + n.length}: an exercise is at most ${cap}.`);
  });
  const bars = Math.ceil(end / beatsPerBar(ts) - 1e-9);
  // A dynamic holds from its start time onward and covers every note that starts then, whichever hand lists it.
  const dynamicAt = new Map<number, 'p' | 'f'>();
  for (const n of o.notes) if (n.dynamic !== undefined) dynamicAt.set(n.start, n.dynamic);
  const velocityOf = new Map<PianoExerciseNote, number>();
  let dynamic: 'p' | 'f' | undefined;
  for (const n of [...o.notes].sort((a, b) => a.start - b.start)) {
    dynamic = dynamicAt.get(n.start) ?? dynamic;
    velocityOf.set(n, dynamic === undefined ? SCHOOL_VELOCITY.none : SCHOOL_VELOCITY[dynamic]);
  }
  const base = emptySong({ genre: 'ballad', key: 'C', bpm: o.bpm, seed: 'piano-school', timeSignature: ts });
  const section = { name: 'exercise', type: 'part', bars: Array.from({ length: bars }, () => ({ chords: Array.from({ length: pulsesPerBar(ts) }, () => 'C') })) };
  const empty = { instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} };
  const preview = parseSong({ ...base, songStructure: [section], arrangement: { exercise: empty } });
  const out = notesAsPiano(preview, o.notes.map((n) => ({ pitch: n.pitch, start: n.start, length: n.length, velocity: velocityOf.get(n)! })));
  return { song: out.song, pianoName: publicNameOf(out.piano) };
}
