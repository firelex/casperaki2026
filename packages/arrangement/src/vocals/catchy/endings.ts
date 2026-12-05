// Where each melody style's lines end (docs/superpowers/specs/2026-12-05-phrase-endings-and-sub-phrases-design.md):
// data/vocals/endings.json holds the shares of line endings on the chord's root, third, fifth, another chord note or
// outside it, and on each degree of the key, for a section's last line and its other lines. Numbers only;
// scripts/melody-reference/build-endings.ts makes it from the Hooktheory songs. Catchy hook learns from Dr. Luke's.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MELODY_STYLES, type MelodyStyle } from '@casperaki/song-schema/melody-styles';
import { z } from 'zod';

import { SUNG_TYPES } from './habits.js';
import { ENDING_DEGREES, ENDING_KINDS } from './measure.js';

export { ENDING_KINDS };
export type EndingStyle = 'catchyHook' | MelodyStyle;
export const ENDING_STYLES: readonly EndingStyle[] = ['catchyHook', ...MELODY_STYLES];

const share = z.number().min(0).max(1);
const SharesSchema = z
  .object({
    kind: z.object(Object.fromEntries(ENDING_KINDS.map((k) => [k, share])) as Record<(typeof ENDING_KINDS)[number], typeof share>).strict(),
    degree: z.object(Object.fromEntries(ENDING_DEGREES.map((k) => [k, share])) as Record<(typeof ENDING_DEGREES)[number], typeof share>).strict(),
  })
  .strict();
export type EndingShares = z.infer<typeof SharesSchema>;
/** `own`: from the section type's own lines; `all`: from all the style's sections, where the type has too few. */
const TypeSchema = z.object({ last: SharesSchema, other: SharesSchema, from: z.enum(['own', 'all']), n: z.number().int().positive() }).strict();
const StyleSchema = z.object(Object.fromEntries(SUNG_TYPES.map((t) => [t, TypeSchema])) as Record<(typeof SUNG_TYPES)[number], typeof TypeSchema>).strict();
const EndingsSchema = z.object(Object.fromEntries(ENDING_STYLES.map((s) => [s, StyleSchema])) as Record<EndingStyle, typeof StyleSchema>).strict();
export type Endings = z.infer<typeof EndingsSchema>;

const FILE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'data', 'vocals', 'endings.json');
let cached: Endings | undefined;

export function loadEndings(): Endings {
  if (!cached) {
    const parsed = EndingsSchema.safeParse(JSON.parse(readFileSync(FILE, 'utf8')));
    if (!parsed.success) throw new Error(`${FILE} is not the measured line endings: ${parsed.error.message}`);
    cached = parsed.data;
  }
  return cached;
}
