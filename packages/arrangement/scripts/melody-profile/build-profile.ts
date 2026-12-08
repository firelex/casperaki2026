// Measures a genre's melody profile from its real songs into data/vocals/profiles/<genre>.json (src/vocals/catchy/
// profile-build.ts; docs/superpowers/specs/2026-12-08-melody-rules-distilled-design.md).
//   npx tsx scripts/melody-profile/build-profile.ts <genre> <precedent bank> <melody style>
//   e.g. npx tsx scripts/melody-profile/build-profile.ts schlager schlager schlager
//        npx tsx scripts/melody-profile/build-profile.ts brightPop drLuke none   (none: the standard Catchy hook)
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { buildProfile } from '../../src/vocals/catchy/profile-build.js';
import { PROFILES_DIR } from '../../src/vocals/catchy/melody-profile.js';

const [genre, bank, style] = process.argv.slice(2);
if (!genre || !bank || !style) throw new Error('usage: build-profile.ts <genre> <precedent bank> <melody style>');
const file = resolve(PROFILES_DIR, `${genre}.json`);
writeFileSync(file, `${JSON.stringify(buildProfile(genre, bank, style === 'none' ? null : style), null, 1)}\n`);
console.log(`wrote ${file}`);
