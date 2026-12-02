#!/usr/bin/env node
// Takes imported rows of these lowLevels (or single sounds, "<lowLevel>:<preset>") out of
// data/instrument-catalog.union.json (docs/74). Move or delete their files
// in the sample library yourself, then RE-RUN the audit:
//   node scripts/remove-library-sounds.mjs tonalLoopsBass tonalLoopsChord ...
//   node scripts/audit-sample-library.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { removeImportedSounds, InstrumentCatalogSnapshotSchema } from '../dist/index.js';

const CATALOG = resolve(dirname(fileURLToPath(import.meta.url)), '../data/instrument-catalog.union.json');
const lowLevels = process.argv.slice(2);
if (lowLevels.length === 0) {
  process.stderr.write('usage: node scripts/remove-library-sounds.mjs <lowLevel> [...]\n');
  process.exit(2);
}
const catalog = InstrumentCatalogSnapshotSchema.parse(JSON.parse(readFileSync(CATALOG, 'utf8')));
const { snapshot, removed } = removeImportedSounds(catalog, lowLevels);
writeFileSync(CATALOG, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
process.stderr.write(`[remove-library-sounds] ${removed} rows removed; ${snapshot.entries.length} rows, contentHash ${snapshot.contentHash.slice(0, 12)}…\n`);
