// Writes data/vocals/melody-styles.json from the styles' songs, whose notes hooktheory.py wrote to <work>, and the
// Schlager bank (schlager.ts). Numbers only.
//   pnpm -C packages/arrangement exec tsx scripts/melody-reference/build-styles.ts <work>
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MELODY_STYLES, type MelodyStyle } from '@casperaki/song-schema/melody-styles';

import { schlagerSections } from './schlager.js';
import { habit, SUNG_TYPES, type SungType } from '../../src/vocals/catchy/habits.js';
import { LINE_FORMS, lineForm, measureMelody, measureStress, PITCH_MEASURES, RHYTHM_MEASURES, type MelodyNote } from '../../src/vocals/catchy/measure.js';

/** With fewer songs, a section type learns from all the style's sections. */
const MIN_SONGS = 8;

interface Section { readonly style: MelodyStyle; readonly song: string; readonly type: SungType | 'any'; readonly minor: boolean; readonly bars: number; readonly notes: MelodyNote[] }
const work = process.argv[2];
if (!work) throw new Error('build-styles needs the folder hooktheory.py wrote to');
const all = [...(JSON.parse(readFileSync(join(work, 'style-notes.json'), 'utf8')) as Section[]), ...(schlagerSections() as Section[])].map((s) => ({ ...s, measures: measureMelody(s.notes, s.bars), stress: measureStress(s.notes, s.bars), form: lineForm(s.notes) }));
type Measured = (typeof all)[number];

const mean = (xs: readonly number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
const round = (x: number) => Math.round(x * 1000) / 1000;
/** One value per song: the average over its sections. */
const perSong = (sections: readonly Measured[], value: (s: Measured) => number): number[] =>
  [...new Set(sections.map((s) => s.song))].map((song) => mean(sections.filter((s) => s.song === song).map(value)));

const out = Object.fromEntries(
  MELODY_STYLES.map((style) => {
    const own = all.filter((s) => s.style === style);
    const ofType = (type: SungType) => {
      const some = own.filter((s) => s.type === type);
      return new Set(some.map((s) => s.song)).size >= MIN_SONGS ? { from: some } : { from: own, note: "all the style's sections" };
    };
    const sections = Object.fromEntries(
      SUNG_TYPES.map((type) => {
        const { from, note } = ofType(type);
        const songs = [...new Set(from.map((s) => s.song))].map((song) => ({
          song,
          measures: Object.fromEntries([...PITCH_MEASURES, ...RHYTHM_MEASURES].map((m) => [m, mean(from.filter((s) => s.song === song).map((s) => s.measures[m]))])),
        }));
        return [type, { measures: Object.fromEntries([...PITCH_MEASURES, ...RHYTHM_MEASURES].map((m) => [m, habit(songs, m)])), ...(note ? { from: [note] } : {}) }];
      }),
    );
    const stress = (type: SungType) => {
      const { from } = ofType(type);
      const of = (m: keyof Measured['stress']) => Math.round(mean(perSong(from, (s) => s.stress[m])) * 100) / 100;
      return { syllables: of('syllables'), runUp: of('runUp'), neighbours: of('neighbours'), n: new Set(from.map((s) => s.song)).size };
    };
    const choruses = ofType('chorus').from;
    const forms = Object.fromEntries(LINE_FORMS.map((f) => [f, round(mean(perSong(choruses, (s) => Number(s.form === f))))]));
    return [style, { songs: new Set(own.map((s) => s.song)).size, minorShare: round(mean(perSong(own, (s) => Number(s.minor)))), sections, lyrics: { verse: stress('verse'), chorus: stress('chorus'), forms } }];
  }),
);
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'vocals', 'melody-styles.json'), `${JSON.stringify(out, null, 1)}\n`);
for (const [style, s] of Object.entries(out) as [string, { minorShare: number; lyrics: object; sections: Record<string, { measures: Record<string, { mean: number; sd: number }>; from?: string[] }> }][]) {
  console.log(style, 'minor', s.minorShare, JSON.stringify(s.lyrics));
  for (const [type, x] of Object.entries(s.sections)) console.log('  ', type.padEnd(10), Object.entries(x.measures).map(([k, v]) => `${k} ${v.mean}±${v.sd}`).join('  '), x.from ? `[${x.from[0]}]` : '');
}
