// Writes data/vocals/habits.json from the transcribed banks and the measured recordings (recordings.json: numbers only).
//   pnpm -C packages/arrangement exec tsx scripts/melody-reference/build-habits.ts [--recordings <work>] [--hooktheory <work>]
// --recordings measures the notes measure-recordings.py wrote to <work>/<song>/notes.json into recordings.json first.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { bankSamples, buildHabits, buildStress, type HabitGroup, type HabitSample, type SungType } from '../../src/vocals/catchy/habits.js';
import { measureMelody, measureStress, notesByLine, RHYTHM_MEASURES, type Measure, type MelodyNote, type StressMeasures } from '../../src/vocals/catchy/measure.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RECORDINGS = join(HERE, 'recordings.json');
interface Recording {
  readonly song: string;
  readonly group: HabitGroup;
  readonly sections: readonly { readonly type: SungType; readonly measures: Record<(typeof RHYTHM_MEASURES)[number], number>; readonly stress: StressMeasures; readonly syllablesPerLine: number; readonly repeatedLines: number }[];
}
const round = (x: number) => Math.round(x * 1000) / 1000;
const mean = (xs: readonly number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;

if (process.argv[2] === '--recordings') {
  const work = process.argv[3];
  if (!work) throw new Error('--recordings needs the folder measure-recordings.py worked in');
  const songs = Object.keys(JSON.parse(readFileSync(join(HERE, 'songs.json'), 'utf8')) as object).map((song): Recording => {
    const r = JSON.parse(readFileSync(join(work, song, 'notes.json'), 'utf8')) as { group: HabitGroup; sections: { type: SungType; bars: number; notes: MelodyNote[]; repeatedLines: number }[] };
    return {
      song,
      group: r.group,
      sections: r.sections.map((s) => {
        // Rhythm only: the automatic transcription's pitches have octave errors and backing voices in them.
        const all = measureMelody(s.notes, s.bars);
        const measures = Object.fromEntries(RHYTHM_MEASURES.map((m) => [m, round(all[m])])) as Recording['sections'][number]['measures'];
        const sung = notesByLine(s.notes, s.bars).filter((l) => l.length > 0);
        const stress = measureStress(s.notes, s.bars);
        return { type: s.type, measures, stress: { syllables: round(stress.syllables), runUp: round(stress.runUp), neighbours: round(stress.neighbours) }, syllablesPerLine: round(mean(sung.map((l) => l.length))), repeatedLines: s.repeatedLines };
      }),
    };
  });
  writeFileSync(RECORDINGS, `${JSON.stringify(songs, null, 1)}\n`);
}

// More of Dr. Luke's songs, with pitches (hooktheory.py wrote their notes to <work>); numbers only are kept.
const LUKE = join(HERE, 'luke-songs.json');
interface LukeSection { readonly song: string; readonly type: SungType; readonly measures: Record<Measure, number>; readonly stress: StressMeasures }
if (process.argv.includes('--hooktheory')) {
  const work = process.argv[process.argv.indexOf('--hooktheory') + 1];
  if (!work) throw new Error('--hooktheory needs the folder hooktheory.py wrote to');
  const sections = JSON.parse(readFileSync(join(work, 'luke-notes.json'), 'utf8')) as { song: string; type: SungType; bars: number; notes: MelodyNote[] }[];
  const rounded = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round(v as number)])) as T;
  writeFileSync(LUKE, `${JSON.stringify(sections.map((s): LukeSection => ({ song: s.song, type: s.type, measures: rounded(measureMelody(s.notes, s.bars)), stress: rounded(measureStress(s.notes, s.bars)) })), null, 1)}\n`);
}

const recordings = JSON.parse(readFileSync(RECORDINGS, 'utf8')) as Recording[];
const samples: HabitSample[] = recordings.flatMap((r) =>
  r.sections.map((s) => ({ song: r.song, groups: [r.group], type: s.type, pitched: false, general: false, measures: s.measures, stress: s.stress })),
);
const bank = bankSamples();
const plain = (title: string) => title.toLowerCase().replace(/[^a-z]/gu, '');
const known = new Set(bank.map((s) => plain(s.song)));
const more = (JSON.parse(readFileSync(LUKE, 'utf8')) as LukeSection[])
  .filter((s) => ![...known].some((k) => plain(s.song).startsWith(k)))
  .map((s): HabitSample => ({ ...s, groups: ['luke'], pitched: true, general: false }));
console.log(`${new Set(more.map((s) => s.song)).size} more Dr. Luke songs`);
const every = [...bank, ...samples, ...more];
const habits = Object.fromEntries(Object.entries(buildHabits(every)).map(([group, h]) => [group, { stress: buildStress(every, group as HabitGroup), ...h }]));
writeFileSync(join(HERE, '..', '..', 'data', 'vocals', 'habits.json'), `${JSON.stringify(habits, null, 1)}\n`);
for (const [group, h] of Object.entries(habits)) for (const [type, s] of Object.entries(h.sections)) {
  console.log(group.padEnd(9), type.padEnd(10), Object.entries(s.measures).map(([k, v]) => `${k} ${v.mean}`).join('  '), s.from ? `[${s.from.join('; ')}]` : '');
}
for (const [group, h] of Object.entries(habits)) for (const [type, s] of Object.entries(h.stress)) console.log(group.padEnd(9), type.padEnd(7), JSON.stringify(s));
