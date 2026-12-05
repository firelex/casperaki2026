// Writes data/vocals/endings.json: where the lines of each melody style's songs end, on the chord and in the key, from
// the sections hooktheory.py wrote (a line ends on its last note before a breath: measure.ts lineEndings) to <work> (Dr. Luke's for Catchy hook). Numbers only.
//   pnpm -C packages/arrangement exec tsx scripts/melody-reference/build-endings.ts <work>
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ENDING_STYLES, type EndingStyle } from '../../src/vocals/catchy/endings.js';
import { SUNG_TYPES, type SungType } from '../../src/vocals/catchy/habits.js';
import { ENDING_DEGREES, ENDING_KINDS, endingOf, lineEndings, type EndingDegree, type EndingKind, type MelodyNote } from '../../src/vocals/catchy/measure.js';

/** With fewer line endings, a section type learns from all the style's sections. */
const MIN_LINES = 40;

interface Chord { readonly start: number; readonly end: number; readonly root: number; readonly intervals: number[] }
interface Section { readonly style?: EndingStyle; readonly type: SungType | 'any'; readonly bars: number; readonly notes: MelodyNote[]; readonly chords: Chord[]; readonly tonic: number; readonly minor: boolean }
const work = process.argv[2];
if (!work) throw new Error('build-endings needs the folder hooktheory.py wrote to');
const read = (file: string) => JSON.parse(readFileSync(join(work, file), 'utf8')) as Section[];
const sections = [...read('luke-notes.json').map((s) => ({ ...s, style: 'catchyHook' as const })), ...read('style-notes.json')];

interface Ending { readonly last: boolean; readonly kind: EndingKind; readonly degree: EndingDegree }
let unchorded = 0;
const endingsOf = (s: Section): Ending[] => {
  const lines = lineEndings(s.notes, s.bars);
  return lines.flatMap(({ note }, i) => {
    const chord = s.chords.find((c) => c.start <= note.start && note.start < c.end);
    if (!chord) {
      unchorded++;
      return [];
    }
    return [{ last: i === lines.length - 1, ...endingOf(note.midi, chord, s.minor ? (s.tonic + 3) % 12 : s.tonic) }];
  });
};
const round = (x: number) => Math.round(x * 10000) / 10000;
/** Shares rounded, the largest taking the rounding so they sum to 1. */
function shares<K extends string>(keys: readonly K[], values: readonly K[]): Record<K, number> {
  if (values.length === 0) throw new Error('build-endings: no line endings to share');
  const out = Object.fromEntries(keys.map((k) => [k, round(values.filter((v) => v === k).length / values.length)])) as Record<K, number>;
  const top = keys.reduce((a, k) => (out[k] > out[a] ? k : a));
  out[top] = round(out[top] + 1 - keys.reduce((a, k) => a + out[k], 0));
  return out;
}
const sharesOf = (endings: readonly Ending[]) => ({ kind: shares(ENDING_KINDS, endings.map((e) => e.kind)), degree: shares(ENDING_DEGREES, endings.map((e) => e.degree)) });

const out = Object.fromEntries(
  ENDING_STYLES.map((style) => {
    const own = sections.filter((s) => s.style === style);
    if (own.length === 0) throw new Error(`build-endings: no sections for ${style}`);
    return [
      style,
      Object.fromEntries(
        SUNG_TYPES.map((type) => {
          const ofType = own.filter((s) => s.type === type).flatMap(endingsOf);
          const from = type !== 'bridge' && ofType.length >= MIN_LINES ? 'own' : 'all';
          const endings = from === 'own' ? ofType : own.flatMap(endingsOf);
          return [type, { last: sharesOf(endings.filter((e) => e.last)), other: sharesOf(endings.filter((e) => !e.last)), from, n: endings.length }];
        }),
      ),
    ];
  }),
);
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'vocals', 'endings.json'), `${JSON.stringify(out, null, 1)}\n`);
const pct = (x: number) => `${Math.round(x * 100)}%`.padStart(4);
console.log(`(${unchorded} line endings without a chord left out)`);
for (const [style, types] of Object.entries(out)) {
  for (const [type, e] of Object.entries(types as Record<string, { last: ReturnType<typeof sharesOf>; other: ReturnType<typeof sharesOf>; from: string; n: number }>)) {
    if (type === 'bridge') continue;
    const row = (s: ReturnType<typeof sharesOf>) => `${ENDING_KINDS.map((k) => `${k} ${pct(s.kind[k])}`).join(' ')} | on 1 ${pct(s.degree['1'])}, 3 ${pct(s.degree['3'])}, 5 ${pct(s.degree['5'])}`;
    console.log(`${style.padEnd(13)} ${type.padEnd(9)} ${e.from} n=${String(e.n).padEnd(4)} last:  ${row(e.last)}`);
    console.log(`${''.padEnd(37)} other: ${row(e.other)}`);
  }
}
