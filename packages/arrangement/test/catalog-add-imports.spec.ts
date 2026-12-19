// Imported sample packs (docs/74): rows from an import manifest join the effective catalog.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { addImportedSounds, InstrumentCatalogSnapshotSchema, recomputeContentHash, removeImportedSounds, type ImportedSound } from '../src/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const base = InstrumentCatalogSnapshotSchema.parse(JSON.parse(readFileSync(resolve(HERE, '../data/instrument-catalog.snapshot.json'), 'utf8')));

const kick: ImportedSound = {
  family: 'kickDrums', lowLevel: 'kickDrumsElectronic', mainStyle: 'techno', library: 'riemann', preset: 'TEST_Kick_01',
  bpm: null, key: null, info: 'kick; from RK_TEST_Kick_01.wav', normalisation: 'peak -1dBFS', timeSignature: null,
  catalogPath: 'kickDrums/kickDrumsElectronic/kickDrums - kickDrumsElectronic - techno - riemann - TEST_Kick_01.mp3',
};
const tonalLoop: ImportedSound = {
  family: 'tonalLoops', lowLevel: 'tonalLoopsChord', mainStyle: 'techno', library: 'riemann', preset: 'TEST_Chord_Loop_02_130bpm_modified',
  bpm: 130, key: 'C#', info: 'minor; 4 bars', normalisation: '-24LUFS', timeSignature: '4/4',
  catalogPath: 'tonalLoops/tonalLoopsChord/tonalLoops - tonalLoopsChord - techno - riemann - TEST_Chord_Loop_02_130bpm_modified - C#.mp3',
};

describe('addImportedSounds', () => {
  it('adds the rows, marked as imported, with a recomputed hash', () => {
    const { snapshot, added, alreadyPresent } = addImportedSounds(base, [kick, tonalLoop]);
    expect(added).toBe(2);
    expect(alreadyPresent).toBe(0);
    expect(snapshot.entries).toHaveLength(base.entries.length + 2);
    const row = snapshot.entries.find((e) => e.preset === 'TEST_Chord_Loop_02_130bpm_modified');
    expect(row).toMatchObject({ family: 'tonalLoops', mainStyle: 'techno', key: 'C#', bpm: 130, source: 'import' });
    expect(row!.sourceRow).toBeGreaterThanOrEqual(2_000_000);
    expect(snapshot.contentHash).toBe(recomputeContentHash(snapshot.entries));
    expect(snapshot.contentHash).not.toBe(base.contentHash);
    expect(snapshot.vocabulary.mainStyles).toContain('techno');
  });

  it('adds nothing twice when a manifest is applied again', () => {
    const once = addImportedSounds(base, [kick]).snapshot;
    const twice = addImportedSounds(once, [kick]);
    expect(twice.added).toBe(0);
    expect(twice.alreadyPresent).toBe(1);
    expect(twice.snapshot.contentHash).toBe(once.contentHash);
  });

  it('throws when the catalog would look for the file somewhere other than where the import wrote it', () => {
    expect(() => addImportedSounds(base, [{ ...kick, catalogPath: 'kickDrums/kickDrumsElectronic/elsewhere.mp3' }])).toThrow(/would look for/);
  });

  it('throws on a family or style the catalog does not know', () => {
    expect(() => addImportedSounds(base, [{ ...kick, family: 'nope' }])).toThrow();
    expect(() => addImportedSounds(base, [{ ...kick, mainStyle: 'nope' }])).toThrow();
  });
});

describe('addImportedSounds — updateInfo', () => {
  it('replaces the info of an imported row already present, and only with the option', () => {
    const once = addImportedSounds(base, [kick]).snapshot;
    const relabelled = { ...kick, info: 'kick, measured; from RK_TEST_Kick_01.wav' };
    expect(addImportedSounds(once, [relabelled]).infoUpdated).toBe(0);
    const r = addImportedSounds(once, [relabelled], { updateInfo: true });
    expect(r.infoUpdated).toBe(1);
    expect(r.snapshot.entries.find((e) => e.preset === 'TEST_Kick_01')!.info).toBe(relabelled.info);
    expect(r.snapshot.contentHash).not.toBe(once.contentHash);
  });
});

describe('removeImportedSounds', () => {
  it('takes out a whole lowLevel or one sound of it, and throws for a target that matches nothing', () => {
    const withBoth = addImportedSounds(base, [kick, tonalLoop]).snapshot;
    expect(removeImportedSounds(withBoth, ['tonalLoopsChord']).removed).toBe(1);
    const one = removeImportedSounds(withBoth, ['kickDrumsElectronic:TEST_Kick_01']);
    expect(one.removed).toBe(1);
    expect(one.snapshot.entries.some((e) => e.preset === 'TEST_Kick_01')).toBe(false);
    expect(() => removeImportedSounds(withBoth, ['kickDrumsElectronic:nope'])).toThrow(/no imported rows/);
  });
});
