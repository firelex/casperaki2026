// Measures the 3/4 and 6/8 melody profiles (src/vocals/catchy/metre-profile.ts METRE_PROFILES) from the metre banks
// (data/vocals/precedents/metre, written by scripts/transcriptions/convert.py) into data/vocals/profiles/metre/<id>.json
// (src/vocals/catchy/profile-build.ts buildMetreProfile).
//   npx tsx scripts/melody-profile/build-metre-profiles.ts            every metre profile
//   npx tsx scripts/melody-profile/build-metre-profiles.ts <id>...    the ones named (e.g. children-6-8)
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { buildMetreProfile } from '../../src/vocals/catchy/profile-build.js';
import { METRE_PROFILE_IDS, METRE_PROFILES_DIR, type MetreProfileId } from '../../src/vocals/catchy/metre-profile.js';

const named = process.argv.slice(2);
for (const id of named) if (!(METRE_PROFILE_IDS as readonly string[]).includes(id)) throw new Error(`no metre profile "${id}" (${METRE_PROFILE_IDS.join(', ')})`);
mkdirSync(METRE_PROFILES_DIR, { recursive: true });
for (const id of named.length > 0 ? (named as MetreProfileId[]) : METRE_PROFILE_IDS) {
  const profile = buildMetreProfile(id);
  const file = resolve(METRE_PROFILES_DIR, `${id}.json`);
  writeFileSync(file, `${JSON.stringify(profile, null, 1)}\n`);
  console.log(`wrote ${file}: lines of ${profile.line.bars} bars (measured ${profile.line.beats.mean.toFixed(2)} beats, sd ${profile.line.beats.sd.toFixed(2)}, median ${profile.line.medianBeats})`);
}
