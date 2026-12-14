// Copy a part to other sections (Plan 2 Task 3): one track's part in one section given to others, as it plays.
import { parseSong, type Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { copyPart, copyPartSummary, orchestrate, partNotesOf, setSectionChords, TrackEditError } from '../src/index.js';

const BASE = orchestrate({ genre: 'edm', key: 'Eb', bpm: 128, seed: 'ieawq1' });
const TRACK = 'Synths 2';

type Bars = { notes?: Record<string, readonly Record<string, unknown>[] | undefined> }[];
const barsOf = (song: Song, section: string, track: string): Bars => (song.arrangement[section]?.overrides?.[track]?.bars ?? []) as Bars;

/** One bar of explicit notes telling the bar apart: a quarter note at 60 + `tag` on every beat. */
const taggedBar = (tag: number) => ({ notes: Object.fromEntries([0, 1, 2, 3].map((b) => [`${b}.0`, [{ type: 'note', note: 60 + tag, duration: 1 }]])) });

/**
 * BASE with a 16-bar bridge2 after bridge1 (8 bars) whose Synths 2 plays explicit bars tagged 0…15, and Synths 2 silent
 * in bridge1 (the Nobody knows case); `bridge2Part` replaces bridge2's Synths 2 bars.
 */
function fixture(bridge2Part: Bars = Array.from({ length: 16 }, (_, i) => taggedBar(i))): Song {
  const b1 = BASE.songStructure.find((s) => s.name === 'bridge1')!;
  const at = BASE.songStructure.indexOf(b1);
  const bridge2 = { ...b1, name: 'bridge2', bars: [...b1.bars, ...b1.bars], ...(b1.lengthInBars !== undefined ? { lengthInBars: 16 } : {}) };
  const p1 = BASE.arrangement.bridge1!;
  return parseSong({
    ...BASE,
    songStructure: [...BASE.songStructure.slice(0, at + 1), bridge2, ...BASE.songStructure.slice(at + 1)],
    arrangement: {
      ...BASE.arrangement,
      bridge1: { ...p1, instruments: { ...p1.instruments, [TRACK]: false } },
      bridge2: { ...p1, instruments: { ...p1.instruments, [TRACK]: true }, overrides: { ...p1.overrides, [TRACK]: { bars: bridge2Part } } },
    },
  });
}

const refusal = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('expected a refusal');
};

describe('copyPart', () => {
  it("copies bridge2's Synths 2 (its first 8 bars) into bridge1: switched on, the bars as bridge2 plays them, marked hand-written", () => {
    const song = fixture();
    expect(song.arrangement.bridge1!.instruments[TRACK]).toBe(false);
    const out = copyPart(song, { track: TRACK, from: 'bridge2', to: ['bridge1'] });
    expect(out.arrangement.bridge1!.instruments[TRACK]).toBe(true);
    expect(barsOf(out, 'bridge1', TRACK)).toEqual(barsOf(song, 'bridge2', TRACK).slice(0, 8));
    expect(out.arrangement.bridge1!.overrides[TRACK]).toMatchObject({ handWritten: true });
    expect(partNotesOf(out, TRACK, 'bridge1')).toEqual(partNotesOf(song, TRACK, 'bridge2').filter((n) => n.start < 32));
    // nothing else changes
    expect({ ...out, arrangement: { ...out.arrangement, bridge1: song.arrangement.bridge1 } }).toEqual(song);
    expect(copyPartSummary(song, { track: TRACK, from: 'bridge2', to: ['bridge1'] })).toBe('Copied the first 8 bars of Synths 2 in bridge2 into bridge1.');
    // Apply chords keeps the copy, as it keeps a drawn part
    const chords = setSectionChords(out, ['bridge1'], song.songStructure.find((s) => s.name === 'bridge1')!.bars.map(() => ['A#m']));
    expect(chords.arrangement.bridge1!.overrides[TRACK]).toEqual(out.arrangement.bridge1!.overrides[TRACK]);
  });

  it('a source longer than the target copies the target\'s length; bars asks for fewer', () => {
    const song = fixture();
    const out = copyPart(song, { track: TRACK, from: 'bridge2', to: ['bridge1'], bars: 4 });
    expect(partNotesOf(out, TRACK, 'bridge1')).toEqual(partNotesOf(song, TRACK, 'bridge2').filter((n) => n.start < 16));
    expect(barsOf(out, 'bridge1', TRACK)).toHaveLength(8);
    expect(copyPartSummary(song, { track: TRACK, from: 'bridge2', to: ['bridge1'], bars: 4 })).toBe(
      'Copied the first 4 bars of Synths 2 in bridge2 into bridge1 (its other 4 bars stay as they were).',
    );
    expect(refusal(() => copyPart(song, { track: TRACK, from: 'bridge2', to: ['bridge1'], bars: 9 }))).toMatchObject({ status: 400, message: expect.stringMatching(/bridge1 has 8 bars/u) });
    expect(refusal(() => copyPart(song, { track: TRACK, from: 'bridge2', to: ['bridge1'], bars: 0 }))).toBeInstanceOf(TrackEditError);
  });

  it('a source shorter than the target copies the source\'s bars; the rest of the target stays as it was, and the summary says how many bars', () => {
    const song = fixture();
    // bridge2 (16 bars) gets bridge1's Synths (8 bars): bars 9 to 16 keep bridge2's own Synths
    const before = partNotesOf(song, 'Synths', 'bridge2');
    const source = partNotesOf(song, 'Synths', 'bridge1');
    expect(source.length).toBeGreaterThan(0);
    const out = copyPart(song, { track: 'Synths', from: 'bridge1', to: ['bridge2'] });
    expect(barsOf(out, 'bridge2', 'Synths')).toHaveLength(16);
    const after = partNotesOf(out, 'Synths', 'bridge2');
    const clip = (ns: typeof source) => ns.map((n) => ({ ...n, duration: Math.min(n.duration, 32 - n.start) }));
    expect(after.filter((n) => n.start < 32)).toEqual(clip(source.filter((n) => n.start < 32)));
    expect(after.filter((n) => n.start >= 32)).toEqual(before.filter((n) => n.start >= 32));
    expect(copyPartSummary(song, { track: 'Synths', from: 'bridge1', to: ['bridge2'] })).toBe(
      'Copied the 8 bars of Synths in bridge1 into bridge2 (its first 8 bars; its other 8 bars stay as they were).',
    );
    // a target where the track was silent: only the copied bars play
    expect(song.arrangement.verse1!.instruments[TRACK]).not.toBe(true);
    const silent = copyPart(song, { track: TRACK, from: 'bridge2', to: ['verse1'], bars: 2 });
    expect(partNotesOf(silent, TRACK, 'verse1')).toEqual(partNotesOf(song, TRACK, 'bridge2').filter((n) => n.start < 8));
  });

  it('a track the source section does not play refuses, naming both', () => {
    const song = fixture();
    const err = refusal(() => copyPart(song, { track: TRACK, from: 'bridge1', to: ['verse1'] }));
    expect(err).toBeInstanceOf(TrackEditError);
    expect(err).toMatchObject({ status: 400, code: 'part_not_played', message: 'bridge1 does not play Synths 2: there is no part to copy.' });
  });

  it('refuses a part the engine expands itself (an arpeggiator), naming why; and unknown sections, the source as a target, no targets, drums', () => {
    const song = fixture([{ notes: { '0.0': [{ type: 'EDMArpeggiator', chord: 'C', arpeggioType: 'up', arpeggioRhythm: '16th', numberOfOctaves: 1, duration: 4 }] } }]);
    expect(refusal(() => copyPart(song, { track: TRACK, from: 'bridge2', to: ['bridge1'] }))).toMatchObject({ status: 400, code: 'pattern_not_notes', message: expect.stringMatching(/EDMArpeggiator.*cannot be written out/u) });
    const ok = fixture();
    expect(refusal(() => copyPart(ok, { track: TRACK, from: 'bridge2', to: ['nowhere'] }))).toMatchObject({ status: 400, message: expect.stringMatching(/nowhere/u) });
    expect(refusal(() => copyPart(ok, { track: TRACK, from: 'nowhere', to: ['bridge1'] }))).toMatchObject({ status: 400, message: expect.stringMatching(/nowhere/u) });
    expect(refusal(() => copyPart(ok, { track: TRACK, from: 'bridge2', to: ['bridge2'] }))).toMatchObject({ status: 400, message: expect.stringMatching(/onto itself/u) });
    expect(refusal(() => copyPart(ok, { track: TRACK, from: 'bridge2', to: [] }))).toMatchObject({ status: 400 });
    expect(refusal(() => copyPart(ok, { track: 'Drums', from: 'bridge2', to: ['bridge1'] }))).toMatchObject({ status: 400, message: 'Drums take drum hits, not notes.' });
  });
});
