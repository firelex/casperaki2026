// Run a test as if nothing had been approved in the pattern lab yet.
//
// The owner approves pattern-lab proposals into the repo's data
// (data/patterns/authored, drums/bank-index.json `authored-*` styles,
// bass/bank-index.json `authored`). Tests that guard the legacy generators
// (pad bank shape, the bass register of SimpleBass / HipHopBass, the popTight
// drum invariant, partner-track names) must not change every time a pattern
// is approved, so they switch the approved patterns off.
//
// A spec opts in by mocking the three bank modules with the factories below
// (vi.mock calls must sit in the spec file itself, they are hoisted):
//
//   vi.mock('../src/patterns/authored-bank.js', async (orig) => (await import('./without-approved-patterns.js')).mockAuthoredBank(await orig()));
//   vi.mock('../src/patterns/bass-bank.js', async (orig) => (await import('./without-approved-patterns.js')).mockBassBank(await orig()));
//   vi.mock('../src/patterns/drums-bank.js', async (orig) => (await import('./without-approved-patterns.js')).mockDrumsBank(await orig()));
//
// and then wraps a describe in `withoutApprovedPatterns()`. Outside it the
// mocks pass every call through unchanged, so the file's other tests see the
// repo's approved patterns as usual.

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll } from 'vitest';

import type * as AuthoredBank from '../src/patterns/authored-bank.js';
import type * as BassBank from '../src/patterns/bass-bank.js';
import type * as DrumsBank from '../src/patterns/drums-bank.js';

let approvalsOff = false;

/** Switch the approved pattern-lab patterns off for the enclosing describe block. */
export function withoutApprovedPatterns(): void {
  beforeAll(() => {
    approvalsOff = true;
  });
  afterAll(() => {
    approvalsOff = false;
  });
}

const isApproved = (style: string) => style.startsWith('authored-');

let emptyDir: string | undefined;
/** An authored-bank directory with an index that lists no style. */
function emptyAuthoredDir(): string {
  if (!emptyDir) {
    emptyDir = mkdtempSync(join(tmpdir(), 'authored-empty-'));
    writeFileSync(join(emptyDir, 'index.json'), JSON.stringify({ $schemaVersion: 1, styles: {} }));
  }
  return emptyDir;
}

export function mockAuthoredBank(actual: typeof AuthoredBank): typeof AuthoredBank {
  // Only the repo's bank is switched off; a test's own directory is kept.
  const dirFor = (dir: string | undefined) => (approvalsOff && (dir === undefined || dir === actual.AUTHORED_BANK_DIR) ? emptyAuthoredDir() : dir);
  return {
    ...actual,
    authoredStylesFor: (family, genre, dir) => actual.authoredStylesFor(family, genre, dirFor(dir)),
    authoredStylesForSong: (family, ctx, dir) => actual.authoredStylesForSong(family, ctx, dirFor(dir)),
    authoredStyleNames: (dir) => actual.authoredStyleNames(dirFor(dir)),
  };
}

export function mockBassBank(actual: typeof BassBank): typeof BassBank {
  return {
    ...actual,
    authoredBassStylesFor: (genre) => (approvalsOff ? [] : actual.authoredBassStylesFor(genre)),
  };
}

export function mockDrumsBank(actual: typeof DrumsBank): typeof DrumsBank {
  return {
    ...actual,
    selectDrumBlueprint: (rng, genre, styles) => {
      if (!approvalsOff) return actual.selectDrumBlueprint(rng, genre, styles);
      const all = styles ?? actual.describeDrumBank().genreStyles[genre];
      if (!all) throw new Error(`withoutApprovedPatterns: no drum styles for genre "${genre}"`);
      const legacy = all.filter((s) => !isApproved(s));
      if (legacy.length === 0) throw new Error(`withoutApprovedPatterns: genre "${genre}" has only approved drum styles (${all.join(', ')})`);
      return actual.selectDrumBlueprint(rng, genre, legacy);
    },
  };
}
