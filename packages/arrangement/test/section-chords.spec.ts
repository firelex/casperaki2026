// setSectionChords: chords set for some sections (spec 2026-12-11-midi-keyboard-note-entry: chords detected for a
// melody played in from a MIDI keyboard), every part of those sections made again over them, the lead kept.
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { orchestrate, setLeadMelody, setSectionChords, TrackEditError } from '../src/index.js';

const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' });
const chorusBars = base.songStructure.find((s) => s.name === 'chorus1')!.bars.length;
/** One or two chords a bar, as the chord fitter gives them (two: one per half bar). */
const BARS = Array.from({ length: chorusBars }, (_, i) => (i % 2 === 0 ? ['F#'] : ['Ab', 'Bb']));
/** The same bars a chord per beat, as the song's structure holds them. */
const PER_BEAT = BARS.map((b) => (b.length === 1 ? [b[0]!, b[0]!, b[0]!, b[0]!] : [b[0]!, b[0]!, b[1]!, b[1]!]));

/** A track's notes in a section (bar, beat, pitch), in order. */
const notesOf = (song: Song, section: string, track: string) =>
  (song.arrangement[section]!.overrides[track]?.bars ?? []).flatMap((b, bi) =>
    Object.entries(b.notes ?? {}).flatMap(([beat, evs]) => (evs ?? []).map((e) => [bi, beat, (e as { note?: number }).note])),
  );
const bassTrack = 'Bass';

describe('setSectionChords', () => {
  it('the sections get the chords', () => {
    const out = setSectionChords(base, ['chorus1', 'chorus2'], BARS);
    for (const s of ['chorus1', 'chorus2']) expect(out.songStructure.find((x) => x.name === s)!.bars.map((b) => b.chords)).toEqual(PER_BEAT);
    expect(out.songStructure.find((x) => x.name === 'chorus3')!.bars).toEqual(base.songStructure.find((x) => x.name === 'chorus3')!.bars);
    expect((out.generator!.params.params as Record<string, unknown>)['chords']).toEqual({ chorus1: PER_BEAT, chorus2: PER_BEAT });
  });

  it('the lead keeps its notes', () => {
    const played = setLeadMelody(base, { sections: ['chorus1'], notes: [{ start: 0, duration: 2, midi: 66 }, { start: 4, duration: 4, midi: 70 }] });
    const out = setSectionChords(played, ['chorus1'], BARS);
    expect(notesOf(out, 'chorus1', 'Vocal')).toEqual(notesOf(played, 'chorus1', 'Vocal'));
    expect(notesOf(setSectionChords(base, ['chorus1'], BARS), 'chorus1', 'Vocal')).toEqual(notesOf(base, 'chorus1', 'Vocal'));
  });

  it('the bass follows the new chords', () => {
    const out = setSectionChords(base, ['chorus1'], BARS);
    expect(notesOf(out, 'chorus1', bassTrack)).not.toEqual(notesOf(base, 'chorus1', bassTrack));
    expect(notesOf(out, 'verse1', bassTrack)).toEqual(notesOf(base, 'verse1', bassTrack));
  });

  it('a drum hit edited in the section survives Apply chords (review M2)', () => {
    // A hand edit of the drums: chorus1's first bar loses every hit. The drums do not follow the chords, so they stay.
    const drums = base.arrangement['chorus1']!.overrides['Drums']!;
    const edited: Song = {
      ...base,
      arrangement: {
        ...base.arrangement,
        chorus1: { ...base.arrangement['chorus1']!, overrides: { ...base.arrangement['chorus1']!.overrides, Drums: { ...drums, bars: drums.bars!.map((b, i) => (i === 0 ? { ...b, notes: {} } : b)) } } },
      },
    };
    expect(notesOf(edited, 'chorus1', 'Drums')).not.toEqual(notesOf(base, 'chorus1', 'Drums'));
    const out = setSectionChords(edited, ['chorus1'], BARS);
    expect(out.arrangement['chorus1']!.overrides['Drums']).toEqual(edited.arrangement['chorus1']!.overrides['Drums']);
    expect(notesOf(out, 'chorus1', bassTrack)).not.toEqual(notesOf(edited, 'chorus1', bassTrack));
  });

  it('refuses a bar count that does not match', () => {
    let caught: unknown;
    try {
      setSectionChords(base, ['chorus1'], BARS.slice(1));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(TrackEditError);
    expect((caught as TrackEditError).status).toBe(400);
    expect((caught as TrackEditError).code).toBe('bar_count');
  });
});
