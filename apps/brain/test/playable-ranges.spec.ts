// The notes a sound can play (the library's multisampleMetadata.json lowestNote/highestNote), shown when a track's
// sound is changed (owner 2026-12-13: "For changing to an instrument that's not supported, we should display a
// warning when you change").
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { loadValidatedCatalog } from '@casperaki/arrangement';

import { playableRanges } from '../src/sounds/playableRanges.js';
import { diskPathOf } from '../src/sounds/soundCatalog.js';

/** A library folder whose sheet gives `entryId` the range c2..f#3 (and nothing for the rest). */
function library(entryId: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'ranges-'));
  mkdirSync(join(dir, 'instruments'));
  const path = diskPathOf(loadValidatedCatalog().byId.get(entryId)!.matchedPath);
  writeFileSync(join(dir, 'multisampleMetadata.json'), JSON.stringify({ recordings: { [path]: { lowestNote: 'c2', highestNote: 'f#3' } } }));
  return join(dir, 'instruments');
}

describe('playable ranges of sounds', () => {
  const basses = '81ee2630bac36694'; // Session Strings Pro 2 Basses Pizzicato
  it('a recording with a range in the sheet: its lowest and highest note (MIDI)', () => {
    const ranges = playableRanges(library(basses));
    expect(ranges(basses)).toEqual({ low: 36, high: 54 });
  });
  it('a recording without one plays every note: no range', () => {
    expect(playableRanges(library(basses))('850c9a2e77168ef2')).toBeUndefined();
  });
  it('an id the catalogue does not have is an error', () => {
    expect(() => playableRanges(library(basses))('no-such-sound')).toThrow(/no-such-sound/);
  });
});
