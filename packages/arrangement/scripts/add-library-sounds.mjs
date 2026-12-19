#!/usr/bin/env node
// Adds the sounds of one or more import manifests (written by a sample pack's import script, e.g.
// scripts/techno-sounds/import-*.py) to the effective catalog, data/instrument-catalog.union.json (docs/74).
// Rows already present are left as they are, so a manifest can be applied again after an interrupted import.
//
// AFTER running this, copy the files into the sample library (if not yet there) and RE-RUN the audit, so the new
// rows are matched to their files (the brain only uses audited rows):
//   node scripts/add-library-sounds.mjs <manifest.json> [...]
//   node scripts/audit-sample-library.mjs
//
// Each manifest entry: { family, lowLevel, mainStyle, library, preset, bpm, key, info, normalisation, diskPath }, and for a
// loop (percussionLoops, percussionBreaks, tonalLoops) its timeSignature ('4/4', '3/4' or '6/8'): a loop without one is
// refused, as is a time signature on any other sound.
// diskPath is the file's place on disk; the catalog's path is the same except for the folder aliases the audit
// knows (loop bpm bins: percussionLoopsElectronic_120-150bpm on the catalog side is _120-160bpm on disk).

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { addImportedSounds, InstrumentCatalogSnapshotSchema } from '../dist/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CATALOG = resolve(HERE, '../data/instrument-catalog.union.json');
const AUDIT = resolve(HERE, '../data/sample-library.audit.json');

// --update-info: rows already present take the manifest's info (a pack re-annotated after measuring).
const updateInfo = process.argv.includes('--update-info');
const manifests = process.argv.slice(2).filter((a) => a !== '--update-info');
if (manifests.length === 0) {
  process.stderr.write('usage: node scripts/add-library-sounds.mjs <manifest.json> [...]\n');
  process.exit(2);
}

const aliases = JSON.parse(readFileSync(AUDIT, 'utf8')).LEGACY_PROVENANCE?.aliasesApplied;
if (!Array.isArray(aliases)) throw new Error(`${AUDIT} has no LEGACY_PROVENANCE.aliasesApplied`);
const diskToCatalog = new Map(aliases.map((a) => [a.diskLowLevel, a.catalogLowLevel]));

function catalogPathOf(diskPath) {
  const [family, low, ...rest] = diskPath.split('/');
  const cat = diskToCatalog.get(low);
  if (!cat) return diskPath;
  return `${family}/${cat}/${rest.join('/').split(low).join(cat)}`;
}

const sounds = manifests.flatMap((m) =>
  JSON.parse(readFileSync(m, 'utf8')).map((e) => {
    if (typeof e.diskPath !== 'string') throw new Error(`${m}: entry ${e.preset} has no diskPath`);
    return {
      family: e.family, lowLevel: e.lowLevel, mainStyle: e.mainStyle, library: e.library, preset: e.preset,
      bpm: e.bpm ?? null, key: e.key ?? null, info: e.info ?? null, normalisation: e.normalisation ?? null,
      timeSignature: e.timeSignature,
      catalogPath: catalogPathOf(e.diskPath),
    };
  }),
);

const catalog = InstrumentCatalogSnapshotSchema.parse(JSON.parse(readFileSync(CATALOG, 'utf8')));
const { snapshot, added, alreadyPresent, infoUpdated } = addImportedSounds(catalog, sounds, { updateInfo });
writeFileSync(CATALOG, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
process.stderr.write(
  `[add-library-sounds] ${added} rows added, ${alreadyPresent} already present (${infoUpdated} with new info); ` +
  `${snapshot.entries.length} rows, contentHash ${snapshot.contentHash.slice(0, 12)}…\n` +
  `[add-library-sounds] now re-run: node scripts/audit-sample-library.mjs\n`,
);
