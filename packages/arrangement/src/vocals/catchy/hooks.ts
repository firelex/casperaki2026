// The hooks written for the catchy melodies: data/vocals/catchy-hooks.json, built from data/vocals/hooks-catchy/*.hooks by
// scripts/build-catchy-hooks.ts. Not in bank-index.json: its banks feed older songs' draws. hook-strategies.json labels
// the older hooks with the strategy they suit best.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MELODY_STYLES, type MelodyStyle } from '@casperaki/song-schema/melody-styles';
import { z } from 'zod';

import { PrecedentSchema, type Precedent } from '../precedents.js';
import { STRATEGIES, type Strategy } from './strategy.js';

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'data', 'vocals');
const read = (file: string): unknown => JSON.parse(readFileSync(resolve(DATA, file), 'utf8'));

let hooks: readonly Precedent[] | undefined;
let strategies: ReadonlyMap<string, Strategy> | undefined;

export const loadCatchyHooks = (): readonly Precedent[] => (hooks ??= z.array(PrecedentSchema).parse(read('catchy-hooks.json')));

let styleHooks: Readonly<Record<MelodyStyle, readonly Precedent[]>> | undefined;

/** The melodies written for a melody style: data/vocals/style-hooks.json, from hooks-styles/*.hooks by scripts/build-style-hooks.ts. */
export function loadStyleHooks(style: MelodyStyle): readonly Precedent[] {
  styleHooks ??= z.object(Object.fromEntries(MELODY_STYLES.map((s) => [s, z.array(PrecedentSchema).min(1)])) as Record<MelodyStyle, z.ZodArray<typeof PrecedentSchema>>).strict().parse(read('style-hooks.json')) as Record<MelodyStyle, Precedent[]>;
  return styleHooks[style];
}

export function hookStrategy(id: string): Strategy {
  strategies ??= new Map([
    ...Object.entries(z.record(z.enum(STRATEGIES)).parse(read('hook-strategies.json'))),
    ...loadCatchyHooks().map((h) => [String(h.id), z.enum(STRATEGIES).parse(h.properties['strategy'])] as const),
  ]);
  const own = strategies.get(id);
  if (!own) throw new Error(`catchy: the hook "${id}" has no strategy`);
  return own;
}
