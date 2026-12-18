// Each genre's melodic habits: the measures (measure.ts) of the songs it learns from, as means and spreads per section
// type. data/vocals/habits.json holds numbers only; scripts/melody-reference/build-habits.ts makes it from the
// transcribed banks and the measured recordings. The owner's references (2026-12-04): Dr. Luke, Max Martin, Ed Sheeran,
// David Guetta; Schlager, Latin, rock and urban learn from their own banks.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import { rhythmCloseness } from './formula.js';
import { loadPrecedentBank } from '../precedents.js';
import { measureMelody, measureStress, PITCH_MEASURES, precedentNotes, RHYTHM_MEASURES, type Measure, type StressMeasures } from './measure.js';

export const SUNG_TYPES = ['verse', 'preChorus', 'chorus', 'bridge'] as const;
export type SungType = (typeof SUNG_TYPES)[number];

export const HABIT_GROUPS = ['luke', 'martin', 'sheeran', 'guetta', 'schlager', 'latin', 'rock', 'urban'] as const;
export type HabitGroup = (typeof HABIT_GROUPS)[number];

const GROUP_OF: Readonly<Record<string, HabitGroup>> = {
  casperakiPop: 'luke',
  casperakiPopBubblegum: 'luke',
  casperakiPopCandidate: 'luke',
  brightPop: 'martin',
  organicVibes: 'sheeran',
  ballad: 'sheeran',
  edm: 'guetta',
  casperakiDanceExtended: 'guetta',
  schlager: 'schlager',
  latin: 'latin',
  rock: 'rock',
  urban: 'urban',
  // (the children's genre and its kinds: simple, stepwise tunes, nearest the singer-songwriter habits)
  children: 'sheeran',
  childrenAction: 'sheeran',
  childrenListening: 'sheeran',
  childrenWindDown: 'sheeran',
};

/** The habits a song's genre (a derived one's own key) follows. */
export function habitGroup(genre: string): HabitGroup {
  if (!Object.hasOwn(GROUP_OF, genre)) throw new Error(`catchy: the genre "${genre}" has no melodic habits`);
  return GROUP_OF[genre]!;
}

const HabitSchema = z.object({ mean: z.number(), sd: z.number().positive(), n: z.number().int().positive() }).strict();
export type Habit = z.infer<typeof HabitSchema>;
const MeasuresSchema = z.object(Object.fromEntries([...PITCH_MEASURES, ...RHYTHM_MEASURES].map((m) => [m, HabitSchema])) as Record<Measure, typeof HabitSchema>).strict();
export const SectionSchema = z.object({ measures: MeasuresSchema, from: z.array(z.string()).optional() }).strict();
export const StressSchema = z.object({ syllables: z.number().positive(), runUp: z.number().min(0).max(1), neighbours: z.number().min(0).max(1), n: z.number().int().positive() }).strict();
const GroupSchema = z
  .object({
    sections: z.object({ verse: SectionSchema, preChorus: SectionSchema, chorus: SectionSchema, bridge: SectionSchema }).strict(),
    /** How the lines carry the words' stresses, for the lyric writer. */
    stress: z.object({ verse: StressSchema, chorus: StressSchema }).strict(),
  })
  .strict();
const HabitsSchema = z.object(Object.fromEntries(HABIT_GROUPS.map((g) => [g, GroupSchema])) as Record<HabitGroup, typeof GroupSchema>).strict();
export type GroupHabits = z.infer<typeof GroupSchema>;
export type Habits = z.infer<typeof HabitsSchema>;

const FILE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'data', 'vocals', 'habits.json');
let cached: Habits | undefined;

export function loadHabits(): Habits {
  return (cached ??= HabitsSchema.parse(JSON.parse(readFileSync(FILE, 'utf8'))));
}

/** Dr. Luke's pitch habits, and his rhythm as closely as the genre keeps it: the less closely, the wider the range that
 *  counts as typical. */
export function habitsOf(genre: string, type: SungType): Readonly<Record<Measure, Habit>> {
  const luke = loadHabits().luke.sections[type].measures;
  const own = loadHabits()[habitGroup(genre)].sections[type].measures;
  const close = rhythmCloseness(genre);
  const mixed = RHYTHM_MEASURES.map((m) => [m, { mean: close * luke[m].mean + (1 - close) * own[m].mean, sd: (close * luke[m].sd + (1 - close) * own[m].sd) * (1.5 - close / 2), n: own[m].n }] as const);
  return { ...luke, ...(Object.fromEntries(mixed) as Record<(typeof RHYTHM_MEASURES)[number], Habit>) };
}

// ---- building them ----

/** One measured section of a song; a rhythm bank's entry has no pitches. */
export interface HabitSample {
  readonly song: string;
  readonly groups: readonly HabitGroup[];
  readonly type: SungType;
  readonly pitched: boolean;
  readonly measures: Readonly<Partial<Record<Measure, number>>>;
  readonly stress: StressMeasures;
  /** From the drLuke bank: where a group has too few pitched melodies, these stand in. */
  readonly general: boolean;
}

const SONGS: Readonly<Partial<Record<HabitGroup, readonly string[]>>> = {
  luke: ['My life would suck without you', 'Hot n cold', 'I kissed a girl', 'California Gurls', 'Birthday', 'Take it off', 'Timber', 'Tik tok', 'Roar', 'Teenage dream', 'Till the world ends', 'Hold it against me'],
  martin: ['Baby one more time', 'I want it that way', 'As long as you love me', 'Break free', "Can't feel my face", 'Problem', 'Bang bang', 'Since u been gone', 'So what'],
  sheeran: ['Photograph', 'Bad habits', 'Celestial', 'Shivers', 'Thinking out loud', 'American town', 'Beautiful people', 'South of the border', 'Shape of you'],
  guetta: ['Titanium', 'Turn me on', 'When love takes over'],
};
const PITCHED_BANKS = ['drLuke', 'limitedRange', 'schlager'] as const;
const RHYTHM_BANKS = ['rhythmic-ballad', 'rhythmic-dance', 'rhythmic-latin', 'rhythmic-organicVibes', 'rhythmic-rock', 'rhythmic-urban'] as const;
const BANK_GROUP: Readonly<Record<string, HabitGroup>> = { schlager: 'schlager', 'rhythmic-latin': 'latin', 'rhythmic-rock': 'rock', 'rhythmic-urban': 'urban' };
const TYPES: Readonly<Record<string, SungType>> = { Verse: 'verse', 'Pre-chorus': 'preChorus', Prechorus: 'preChorus', Chorus: 'chorus', Bridge: 'bridge' };

/** Every transcribed section the groups learn from. */
export function bankSamples(): HabitSample[] {
  return [...PITCHED_BANKS, ...RHYTHM_BANKS].flatMap((bank) =>
    loadPrecedentBank(bank).flatMap((p): HabitSample[] => {
      const type = TYPES[p.properties.type ?? ''];
      const song = p.properties.source.title ?? p.properties.name;
      if (!type || !song) return []; // an intro: not sung
      const groups = HABIT_GROUPS.filter((g) => BANK_GROUP[bank] === g || SONGS[g]?.includes(song));
      const general = bank === 'drLuke';
      if (groups.length === 0 && !general) return [];
      const { notes, bars } = precedentNotes(p);
      return [{ song, groups, type, general, pitched: (PITCHED_BANKS as readonly string[]).includes(bank), measures: measureMelody(notes, bars), stress: measureStress(notes, bars) }];
    }),
  );
}

/** The fewest melodies a habit is taken from; with fewer, others stand in (recorded as `from`). */
const MIN_SAMPLES = 3;
const FLOOR: Readonly<Partial<Record<Measure, number>>> = { range: 0.5, notesPerBar: 0.5, lineRest: 0.5 };

export function habit(samples: readonly Pick<HabitSample, 'song' | 'measures'>[], measure: Measure): Habit {
  const xs = samples.map((s) => {
    const x = s.measures[measure];
    if (x === undefined) throw new Error(`catchy: "${s.song}" has no ${measure}`);
    return x;
  });
  const mean = xs.reduce((a, x) => a + x, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length);
  const round = (x: number) => Math.round(x * 1000) / 1000;
  return { mean: round(mean), sd: round(Math.max(FLOOR[measure] ?? 0.05, sd)), n: xs.length };
}

export function buildHabits(samples: readonly HabitSample[]): Record<HabitGroup, Pick<GroupHabits, 'sections'>> {
  const of = (group: HabitGroup) => {
    const own = samples.filter((s) => s.groups.includes(group));
    const section = (type: SungType): GroupHabits['sections'][SungType] => {
      const from: string[] = [];
      let rhythm = own.filter((s) => s.type === type);
      if (rhythm.length < MIN_SAMPLES) {
        if (type === 'bridge') return { ...section('preChorus'), from: ['the pre-chorus'] };
        rhythm = own;
        from.push('rhythm: the group\'s other sections too');
      }
      let pitched = own.filter((s) => s.type === type && s.pitched);
      if (pitched.length < MIN_SAMPLES) {
        pitched = samples.filter((s) => s.general && s.type === type);
        from.push('pitch: the drLuke bank');
      }
      if (rhythm.length === 0 || pitched.length === 0) throw new Error(`catchy: no melodies to learn the ${group} ${type} from`);
      const measures = Object.fromEntries([...PITCH_MEASURES.map((m) => [m, habit(pitched, m)]), ...RHYTHM_MEASURES.map((m) => [m, habit(rhythm, m)])]) as Record<Measure, Habit>;
      return { measures, ...(from.length > 0 ? { from } : {}) };
    };
    return { sections: { verse: section('verse'), preChorus: section('preChorus'), chorus: section('chorus'), bridge: section('bridge') } };
  };
  return Object.fromEntries(HABIT_GROUPS.map((g) => [g, of(g)])) as Record<HabitGroup, Pick<GroupHabits, 'sections'>>;
}

/** Where a group's lines are stressed, from its own songs only. */
export function buildStress(samples: readonly HabitSample[], group: HabitGroup): GroupHabits['stress'] {
  const of = (type: SungType) => {
    const own = samples.filter((s) => s.groups.includes(group) && s.type === type);
    if (own.length < MIN_SAMPLES) throw new Error(`catchy: too few songs to learn where the ${group} ${type} is stressed`);
    const mean = (m: keyof StressMeasures) => Math.round((own.reduce((a, s) => a + s.stress[m], 0) / own.length) * 100) / 100;
    return { syllables: mean('syllables'), runUp: mean('runUp'), neighbours: mean('neighbours'), n: own.length };
  };
  return { verse: of('verse'), chorus: of('chorus') };
}
