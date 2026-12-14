// Writes apps/web/src/producer/assistantTools.json: the names of the song assistant's tools (TOOLS in
// src/assistant/tools.ts), sorted. The AI producer's click paths (apps/web/src/producer/clickPaths.ts) are keyed by these
// names, and the web test checks every click path names a real tool against this file, so the web needs no brain import.
// Run after adding, renaming or removing a tool:
//
//   pnpm -C apps/brain producer:tools

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { TOOLS } from '../src/assistant/tools.js';

const out = fileURLToPath(new URL('../../web/src/producer/assistantTools.json', import.meta.url));
const names = TOOLS.map((t) => t.name).sort();
const dupes = names.filter((n, i) => names[i - 1] === n);
if (dupes.length > 0) throw new Error(`The assistant has tools with the same name: ${dupes.join(', ')}`);
writeFileSync(out, `${JSON.stringify(names, null, 2)}\n`);
console.log(`Wrote ${names.length} tool names to ${out}`);
