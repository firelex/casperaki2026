// Checks the hooks in data/vocals/hooks-catchy/*.hooks and writes data/vocals/catchy-hooks.json, and labels the older
// hooks with the strategy they suit best (data/vocals/hook-strategies.json).
//   pnpm -C packages/arrangement exec tsx scripts/build-catchy-hooks.ts [--check <file name without .hooks>]
// --check: check that one file and write nothing.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { copiedSong } from '../src/vocals/catchy/copy-check.js';
import { melodyCost } from '../src/vocals/catchy/cost.js';
import { habitsOf, type SungType } from '../src/vocals/catchy/habits.js';
import { precedentNotes } from '../src/vocals/catchy/measure.js';
import { STRATEGIES } from '../src/vocals/catchy/strategy.js';
import { parseHookText, type HookEntry } from '../src/vocals/hook-text.js';
import { loadPrecedentBank, type Precedent } from '../src/vocals/precedents.js';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'vocals');
const SRC = join(DATA, 'hooks-catchy');
const only = process.argv[2] === '--check' ? process.argv[3] : undefined;
if (process.argv[2] === '--check' && !only) throw new Error('--check needs a file name');

const GROUPS = ['brightPop-bubblegum', 'brightPop-between', 'brightPop-edgy', 'edm-bubblegum', 'schlager-bubblegum', 'rock-edgy', 'urban-edgy', 'ballad-between', 'organicVibes-between', 'latin-between', 'formula-bubblegum', 'formula-between', 'formula-edgy'];
const TYPES: Readonly<Record<string, SungType>> = { Verse: 'verse', 'Pre-chorus': 'preChorus', Chorus: 'chorus', Bridge: 'bridge' };
const PER_TYPE = 10;
const MAX_EDM_NOTES_PER_BAR = 2.5;

const errors: string[] = [];
const files = readdirSync(SRC).filter((f) => f.endsWith('.hooks')).map((f) => basename(f, '.hooks')).sort();
const unknown = files.filter((f) => !GROUPS.includes(f));
if (unknown.length > 0) errors.push(`unknown files: ${unknown.join(', ')}`);
const missing = GROUPS.filter((g) => !files.includes(g) && (only === undefined || only === g));
if (missing.length > 0) errors.push(`missing files: ${missing.join(', ')}`);

const old = loadPrecedentBank('hooks');
const names = new Map(old.map((h) => [h.properties.name, String(h.id)]));
const melodies = new Map(old.map((h) => [JSON.stringify(h.melody), String(h.id)]));
const all: HookEntry[] = [];
for (const file of files.filter((f) => GROUPS.includes(f) && (only === undefined || f === only))) {
  const [style, strategy] = file.split('-');
  const { hooks, errors: wrong } = parseHookText(readFileSync(join(SRC, `${file}.hooks`), 'utf8'), `catchy-${file}`);
  errors.push(...wrong);
  for (const type of Object.keys(TYPES)) {
    const count = hooks.filter((h) => h.properties.type === type).length;
    if (count !== PER_TYPE) errors.push(`${file}: ${count} correct hooks of type ${type}, not ${PER_TYPE}`);
  }
  for (const h of hooks) {
    const err = (m: string) => errors.push(`${file} "${h.properties.name}": ${m}`);
    // The formula's hooks (measured from Dr. Luke's songs) belong to no style: every genre may use them.
    const wantedStyle = style === 'formula' ? undefined : style;
    if (h.properties.style !== wantedStyle || h.properties.strategy !== strategy) err(`needs ${wantedStyle ? `"style: ${wantedStyle}"` : 'no style'} and "strategy: ${strategy}"`);
    const song = copiedSong(precedentNotes(h as unknown as Precedent).notes);
    if (song) err('8 or more notes in a row are the same as in a known song: write another line');
    if (style === 'edm' && h.properties.busyness > MAX_EDM_NOTES_PER_BAR) err(`${h.properties.busyness} notes a bar; at most ${MAX_EDM_NOTES_PER_BAR}`);
    const sig = JSON.stringify(h.melody);
    if (names.has(h.properties.name!)) err(`the name is already used by ${names.get(h.properties.name!)}`);
    if (melodies.has(sig)) err(`the same melody as ${melodies.get(sig)}`);
    names.set(h.properties.name!, h.id);
    melodies.set(sig, h.id);
  }
  all.push(...hooks);
}
if (errors.length > 0) {
  console.error(`${errors.length} problem(s):\n${errors.map((e) => `  - ${e}`).join('\n')}`);
  process.exit(1);
}
console.log(`${all.length} hooks, all correct`);
if (only === undefined) {
  writeFileSync(join(DATA, 'catchy-hooks.json'), `[\n${all.map((h) => JSON.stringify(h)).join(',\n')}\n]\n`);
  const labels = Object.fromEntries(
    old.map((h) => {
      const type = TYPES[h.properties.type ?? ''];
      if (!type) throw new Error(`${String(h.id)}: no section type`);
      const { notes, bars } = precedentNotes(h);
      const habits = habitsOf(String(h.properties['style'] ?? 'brightPop'), type);
      const cost = (strategy: (typeof STRATEGIES)[number]) => melodyCost({ notes, bars, type, habits, strategy, repairedShare: 0 });
      return [String(h.id), [...STRATEGIES].sort((a, b) => cost(a) - cost(b))[0]!];
    }),
  );
  writeFileSync(join(DATA, 'hook-strategies.json'), `${JSON.stringify(labels, null, 1)}\n`);
  console.log(`older hooks: ${STRATEGIES.map((s) => `${s} ${Object.values(labels).filter((x) => x === s).length}`).join(', ')}`);
}
