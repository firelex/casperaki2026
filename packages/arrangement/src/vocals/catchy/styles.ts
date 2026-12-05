// The melody styles' habits (docs/superpowers/specs/2026-12-05-melody-styles-design.md): data/vocals/melody-styles.json holds
// numbers only; scripts/melody-reference/build-styles.ts makes it. Every style brings lyric habits: its tunes need lines
// of their own length, and a chorus that comes back as they do.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MELODY_STYLES, type MelodyStyle } from '@casperaki/song-schema/melody-styles';
import { z } from 'zod';

import { SectionSchema, StressSchema } from './habits.js';
import { LINE_FORMS, type LineForm } from './measure.js';

const StyleSchema = z
  .object({
    songs: z.number().int().positive(),
    /** Share of its melodies in a minor key. */
    minorShare: z.number().min(0).max(1),
    sections: z.object({ verse: SectionSchema, preChorus: SectionSchema, chorus: SectionSchema, bridge: SectionSchema }).strict(),
    lyrics: z
      .object({
        verse: StressSchema,
        chorus: StressSchema,
        /** How often the chorus comes back in each form. */
        forms: z.object(Object.fromEntries(LINE_FORMS.map((f) => [f, z.number().min(0).max(1)])) as Record<LineForm, z.ZodNumber>).strict(),
      })
      .strict(),
  })
  .strict();
export type StyleHabits = z.infer<typeof StyleSchema>;
const StylesSchema = z.object(Object.fromEntries(MELODY_STYLES.map((s) => [s, StyleSchema])) as Record<MelodyStyle, typeof StyleSchema>).strict();

const FILE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'data', 'vocals', 'melody-styles.json');
let cached: Readonly<Record<MelodyStyle, StyleHabits>> | undefined;

export const loadMelodyStyles = (): Readonly<Record<MelodyStyle, StyleHabits>> => (cached ??= StylesSchema.parse(JSON.parse(readFileSync(FILE, 'utf8'))));
