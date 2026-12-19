// Loops carry a metre (task 7 of docs/superpowers/plans/2026-12-19-three-four-six-eight): every loop row of the
// catalogue records its time signature (all the library's loops are 4/4 recordings), the catalogue refuses a loop row
// without one, a song draws only loops in its own metre, and a user adding a loop of another metre is refused with
// "This loop is in 4/4; this song is in 3/4."
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { createRng } from '@casperaki/music-theory';
import { loopMetreRefusal, parseSong, type Song } from '@casperaki/song-schema';

import {
  addImportedSounds,
  assertLoopTimeSignatures,
  editTrack,
  InstrumentCatalogSnapshotSchema,
  isLoopFamily,
  loadEffectiveCatalogSnapshot,
  loadValidatedCatalog,
  setTransition,
  TrackEditError,
  type ImportedSound,
} from '../src/index.js';
import { selectLoop } from '../src/selection/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const base = InstrumentCatalogSnapshotSchema.parse(JSON.parse(readFileSync(resolve(HERE, '../data/instrument-catalog.snapshot.json'), 'utf8')));
const fixture = (name: string): Song => parseSong(JSON.parse(readFileSync(resolve(HERE, `../../song-schema/test/fixtures/metre/${name}.json`), 'utf8')));
const waltz = fixture('waltz-3-4');
const jig = fixture('jig-6-8');

const tonalLoop: ImportedSound = {
  family: 'tonalLoops', lowLevel: 'tonalLoopsChord', mainStyle: 'techno', library: 'riemann', preset: 'TEST_Chord_Loop_02_130bpm_modified',
  bpm: 130, key: 'C#', info: 'minor; 4 bars', normalisation: '-24LUFS', timeSignature: '4/4',
  catalogPath: 'tonalLoops/tonalLoopsChord/tonalLoops - tonalLoopsChord - techno - riemann - TEST_Chord_Loop_02_130bpm_modified - C#.mp3',
};
const kick: ImportedSound = {
  family: 'kickDrums', lowLevel: 'kickDrumsElectronic', mainStyle: 'techno', library: 'riemann', preset: 'TEST_Kick_01',
  bpm: null, key: null, info: 'kick', normalisation: 'peak -1dBFS', timeSignature: null,
  catalogPath: 'kickDrums/kickDrumsElectronic/kickDrums - kickDrumsElectronic - techno - riemann - TEST_Kick_01.mp3',
};

/** A 4/4 percussion fill of the validated catalogue (a loop: tempo-matched audio). */
const fill = () => {
  const row = loadValidatedCatalog().entries.find((e) => e.lowLevel === 'percussionBreaksFills');
  if (!row) throw new Error('the catalogue has no percussion fill');
  return row;
};
/** A 4/4 percussion loop of the validated catalogue. */
const percussionLoop = () => {
  const row = loadValidatedCatalog().entries.find((e) => e.family === 'percussionLoops');
  if (!row) throw new Error('the catalogue has no percussion loop');
  return row;
};

const refusal = (fn: () => unknown): TrackEditError => {
  try {
    fn();
  } catch (err) {
    if (err instanceof TrackEditError) return err;
    throw err;
  }
  throw new Error('expected a refusal');
};

describe('the refusal message', () => {
  it('names both metres', () => {
    expect(loopMetreRefusal('4/4', '3/4')).toBe('This loop is in 4/4; this song is in 3/4.');
    expect(loopMetreRefusal('4/4', '6/8')).toBe('This loop is in 4/4; this song is in 6/8.');
  });
});

describe('loop rows of the catalogue carry their metre', () => {
  it('the import refuses a loop row without a time signature', () => {
    expect(() => addImportedSounds(base, [{ ...tonalLoop, timeSignature: null }])).toThrow(/TEST_Chord_Loop_02_130bpm_modified.*time signature/u);
  });

  it('the import refuses a time signature on a sound that is no loop', () => {
    expect(() => addImportedSounds(base, [{ ...kick, timeSignature: '4/4' }])).toThrow(/TEST_Kick_01.*is no loop/u);
  });

  it('the import keeps the metre of a loop row', () => {
    const { snapshot } = addImportedSounds(base, [tonalLoop, kick]);
    expect(snapshot.entries.find((e) => e.preset === tonalLoop.preset)?.timeSignature).toBe('4/4');
    expect(snapshot.entries.find((e) => e.preset === kick.preset)?.timeSignature).toBeUndefined();
  });

  it('the catalogue check throws on a loop row without a time signature, and on a metre outside the loops', () => {
    const loopRow = { ...percussionLoop(), timeSignature: undefined };
    expect(() => assertLoopTimeSignatures([loopRow])).toThrow(/has no time signature/u);
    const kickRow = loadValidatedCatalog().entries.find((e) => e.family === 'kickDrums')!;
    expect(() => assertLoopTimeSignatures([{ ...kickRow, timeSignature: '4/4' }])).toThrow(/is no loop/u);
  });

  it('every loop row of the effective catalogue is in 4/4 (the library is recorded in common time), and no other row has a metre', () => {
    const entries = loadEffectiveCatalogSnapshot().entries;
    const loops = entries.filter((e) => isLoopFamily(e.family));
    expect(loops.length).toBeGreaterThan(20_000);
    expect(new Set(loops.map((e) => e.timeSignature))).toEqual(new Set(['4/4']));
    expect(entries.filter((e) => !isLoopFamily(e.family) && e.timeSignature !== undefined)).toEqual([]);
  });
});

describe('a song draws only loops in its own metre', () => {
  const entries = loadValidatedCatalog().entries;
  const bpm = percussionLoop().bpm!;

  it('a 4/4 ballad draws a 4/4 loop', () => {
    const loop = selectLoop(createRng('metre-loops'), entries, 'ballad', bpm, '4/4');
    expect(loop?.entry.timeSignature).toBe('4/4');
  });

  it('a 3/4 and a 6/8 song throw: the library has only 4/4 loops', () => {
    expect(() => selectLoop(createRng('metre-loops'), entries, 'ballad', bpm, '3/4')).toThrow(/no percussion loop in 3\/4/u);
    expect(() => selectLoop(createRng('metre-loops'), entries, 'brightPop', bpm, '6/8')).toThrow(/no percussion loop in 6\/8/u);
  });
});

describe('adding a loop of another metre is refused', () => {
  it('Change sound with a 4/4 loop on the waltz: 400 with the message', () => {
    const err = refusal(() => editTrack(waltz, { kind: 'changeSound', track: 'Keys', soundId: percussionLoop().id }));
    expect(err.status).toBe(400);
    expect(err.message).toBe('This loop is in 4/4; this song is in 3/4.');
  });

  it('Add sound (a new track) with a 4/4 loop on the jig: 400 with the message', () => {
    const err = refusal(() => editTrack(jig, { kind: 'addTrack', family: 'keys', segments: [jig.songStructure[0]!.name], soundId: percussionLoop().id }));
    expect(err.status).toBe(400);
    expect(err.message).toBe('This loop is in 4/4; this song is in 6/8.');
  });

  it('a percussion fill chosen for the waltz: 400 with the message', () => {
    const err = refusal(() =>
      setTransition(waltz, { segments: [waltz.songStructure[0]!.name], type: 'percussionBreaksFills', placement: 'midSegment', on: true, soundId: fill().id }),
    );
    expect(err.status).toBe(400);
    expect(err.message).toBe('This loop is in 4/4; this song is in 3/4.');
  });

  it('a percussion build-up switched on in the jig without a sound: 400 with the message (the pick would be a 4/4 loop)', () => {
    const err = refusal(() => setTransition(jig, { segments: [jig.songStructure[0]!.name], type: 'percussionBreaksBuildups', placement: 'midSegment', on: true }));
    expect(err.status).toBe(400);
    expect(err.message).toBe('This loop is in 4/4; this song is in 6/8.');
  });
});
