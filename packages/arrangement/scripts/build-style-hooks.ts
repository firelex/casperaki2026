// Checks the melodies written for the melody styles (data/vocals/hooks-styles/<style>.hooks) and writes data/vocals/style-hooks.json.
//   pnpm -C packages/arrangement exec tsx scripts/build-style-hooks.ts [--check <style>]
// --check: check that one file, show how close it is to the style's songs, and write nothing.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MELODY_STYLES, type MelodyStyle } from '@casperaki/song-schema/melody-styles';

import { copiedSong } from '../src/vocals/catchy/copy-check.js';
import type { SungType } from '../src/vocals/catchy/habits.js';
import { loadCatchyHooks } from '../src/vocals/catchy/hooks.js';
import { LINE_FORMS, lineForm, measureMelody, precedentNotes, type Measure } from '../src/vocals/catchy/measure.js';
import { loadMelodyStyles } from '../src/vocals/catchy/styles.js';
import { parseHookText, type HookEntry } from '../src/vocals/hook-text.js';
import { loadPrecedentBank, type Precedent } from '../src/vocals/precedents.js';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'vocals');
// The fewest hooks each type needs in every style; a style may have more (Schlager has 40 verses, 2026-12-08).
const COUNTS: Readonly<Record<string, readonly [SungType, number]>> = { Verse: ['verse', 10], 'Pre-chorus': ['preChorus', 10], Chorus: ['chorus', 30], Bridge: ['bridge', 10] };
const only = process.argv[2] === '--check' ? (process.argv[3] as MelodyStyle) : undefined;
if (process.argv[2] === '--check' && !MELODY_STYLES.includes(only!)) throw new Error(`--check needs a style: ${MELODY_STYLES.join(', ')}`);

const errors: string[] = [];
const others = [...loadPrecedentBank('hooks'), ...loadCatchyHooks()];
const names = new Map(others.map((h) => [h.properties.name, String(h.id)]));
const melodies = new Map(others.map((h) => [JSON.stringify(h.melody), String(h.id)]));
const out: Partial<Record<MelodyStyle, HookEntry[]>> = {};
for (const style of only ? [only] : MELODY_STYLES) {
  const { hooks, errors: wrong } = parseHookText(readFileSync(join(DATA, 'hooks-styles', `${style}.hooks`), 'utf8'), `style-${style}`);
  errors.push(...wrong);
  for (const [type, [, count]] of Object.entries(COUNTS)) {
    const have = hooks.filter((h) => h.properties.type === type).length;
    if (have < count) errors.push(`${style}: ${have} correct hooks of type ${type}, fewer than the ${count} needed`);
  }
  for (const h of hooks) {
    const err = (m: string) => errors.push(`${style} "${h.properties.name}": ${m}`);
    if (h.properties.style !== undefined || h.properties.strategy !== 'between') err('needs "strategy: between" and no "style:"');
    if (copiedSong(precedentNotes(h as unknown as Precedent).notes)) err('8 or more notes in a row are the same as in a known song: write another line');
    const sig = JSON.stringify(h.melody);
    if (names.has(h.properties.name)) err(`the name is already used by ${names.get(h.properties.name)}`);
    if (melodies.has(sig)) err(`the same melody as ${melodies.get(sig)}`);
    names.set(h.properties.name, h.id);
    melodies.set(sig, h.id);
  }
  out[style] = hooks;
  if (only) {
    const habits = loadMelodyStyles()[style];
    for (const [type, [own]] of Object.entries(COUNTS)) {
      const notes = hooks.filter((h) => h.properties.type === type).map((h) => precedentNotes(h as unknown as Precedent).notes);
      if (notes.length === 0) continue;
      const average = (m: Measure) => notes.reduce((a, n) => a + measureMelody(n, 8)[m], 0) / notes.length;
      console.log(`${type} (average of ${notes.length}, then the style's):  ${Object.entries(habits.sections[own].measures).map(([m, h]) => `${m} ${average(m as Measure).toFixed(2)}/${h.mean.toFixed(2)}${Math.abs(average(m as Measure) - h.mean) > h.sd / 2 ? ' TOO FAR' : ''}`).join('  ')}`);
      console.log(`   how the lines come back:  ${LINE_FORMS.map((f) => `${f} ${Math.round((100 * notes.filter((n) => lineForm(n) === f).length) / notes.length)}%${type === 'Chorus' ? `/${Math.round(100 * habits.lyrics.forms[f])}%` : ''}`).join('  ')}`);
    }
  }
}
if (errors.length > 0) {
  console.error(`${errors.length} problem(s):\n${errors.map((e) => `  - ${e}`).join('\n')}`);
  process.exit(1);
}
console.log(`${Object.values(out).flat().length} hooks, all correct`);
if (!only) writeFileSync(join(DATA, 'style-hooks.json'), `{\n${MELODY_STYLES.map((s) => `"${s}": [\n${out[s]!.map((h) => JSON.stringify(h)).join(',\n')}\n]`).join(',\n')}\n}\n`);
