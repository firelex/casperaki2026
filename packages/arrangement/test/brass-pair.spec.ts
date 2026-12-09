// Brass pairs (docs/superpowers/specs/2026-12-09-brass-writer-design.md): a song's brass is two tracks of one sound,
// its Staccato recording for stabs and its Legato one for held notes and slides.
import { describe, expect, it } from 'vitest';

import { loadValidatedCatalog } from '../src/catalog/validated-catalog.js';
import { brassPairOf, brassRoleOf, BRASS_LONG_LANE, isSoloBrass, pairedBrass } from '../src/selection/brass-pair.js';
import { laneFamilyOf } from '../src/selection/index.js';

const entries = loadValidatedCatalog().entries;
const byId = (id: string) => {
  const e = entries.find((x) => x.id === id);
  if (!e) throw new Error(`no catalog row ${id}`);
  return e;
};

describe('brass pairs', () => {
  it('pairs a Staccato row with the Legato row of the same sound, both ways', () => {
    for (const [a, b] of [
      ['0c1f362a009f624b', 'bfaef4e478e9fdaa'], // Bright Section
      ['5c62285506405af2', '9379154162c77cc6'], // Alto Sax
      ['2636cb9a6faeb141', '67f957568ce6ad0e'], // Tenor Trombone
    ]) {
      expect(brassPairOf(byId(a!), entries).id).toBe(b);
      expect(brassPairOf(byId(b!), entries).id).toBe(a);
    }
  });

  it('a sound with no Legato recording has no pair', () => {
    expect(() => brassPairOf(byId('81bf60e2eb4f16fa'), entries)).toThrow(/no Legato/u);
  });

  it('16 brass rows have a pair', () => {
    expect(pairedBrass(entries)).toHaveLength(16);
  });

  it('roles and solo sounds', () => {
    expect(brassRoleOf('popBrassBrightBrassSectionStaccato')).toBe('stabs');
    expect(brassRoleOf('popBrassReedsSoloLegato')).toBe('long');
    expect(() => brassRoleOf('popBrassSomething')).toThrow();
    expect(isSoloBrass('popBrassReedsSoloLegato')).toBe(true);
    expect(isSoloBrass('popBrassSoloStaccato')).toBe(true);
    expect(isSoloBrass('popBrassReedsSectionLegato')).toBe(false);
  });

  it('the long brass lane is a brass lane', () => {
    expect(BRASS_LONG_LANE).toBe('PopBrass Long');
    expect(laneFamilyOf('PopBrass Long')).toBe('popBrass');
    expect(laneFamilyOf('PopBrass Long 2')).toBe('popBrass');
    expect(laneFamilyOf('PopBrass 2')).toBe('popBrass');
    expect(laneFamilyOf('Keys Long')).toBeUndefined();
  });
});
