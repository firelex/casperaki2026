// Writes data/vocals/habits.json from the transcribed banks and the measured recordings (recordings.json: numbers only).
//   pnpm -C packages/arrangement exec tsx scripts/melody-reference/build-habits.ts
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { bankSamples, buildHabits } from '../../src/vocals/catchy/habits.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const habits = buildHabits(bankSamples());
writeFileSync(join(ROOT, 'data', 'vocals', 'habits.json'), `${JSON.stringify(habits, null, 1)}\n`);
for (const [group, h] of Object.entries(habits)) for (const [type, s] of Object.entries(h.sections)) {
  console.log(group.padEnd(9), type.padEnd(10), Object.entries(s.measures).map(([k, v]) => `${k} ${v.mean}`).join('  '), s.from ? `[${s.from.join('; ')}]` : '');
}
