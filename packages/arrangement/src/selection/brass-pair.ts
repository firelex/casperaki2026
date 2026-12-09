// Brass pairs (docs/superpowers/specs/2026-12-09-brass-writer-design.md, owner-approved 2026-12-09): a song's brass is
// two tracks of one brass sound, its Staccato recording for stabs ("PopBrass") and its Legato one for held notes and
// slides ("PopBrass Long"). Staccato samples are short however long the note is written; held notes need Legato.

import type { ValidatedCatalogEntry } from '../catalog/validated-catalog.js';

export type BrassRole = 'stabs' | 'long';

/** The stabs lane's name: the brass family's lane base name (selection/index.ts LANE_BASE_NAME.popBrass). */
export const BRASS_STABS_LANE = 'PopBrass';
/** The long brass lane's name. */
export const BRASS_LONG_LANE = 'PopBrass Long';

/** Which track a brass recording belongs on. */
export function brassRoleOf(lowLevel: string): BrassRole {
  if (lowLevel.startsWith('popBrass') && lowLevel.endsWith('Staccato')) return 'stabs';
  if (lowLevel.startsWith('popBrass') && lowLevel.endsWith('Legato')) return 'long';
  throw new Error(`brassRoleOf: "${lowLevel}" is neither a Staccato nor a Legato brass recording`);
}

/** A single instrument (trumpet, trombone, a sax): it plays one note at a time. */
export const isSoloBrass = (lowLevel: string): boolean => /^popBrass(Reeds)?Solo(Legato|Staccato)$/u.test(lowLevel);

const swap = (s: string, from: string, to: string) => s.replace(new RegExp(`${from}$`, 'u'), to);

/** The other recording of the same brass sound: Staccato ⇄ Legato in both the low level and the preset name ("Alto
 *  Sax Staccato" ⇄ "Alto Sax Legato"; several sounds share a low level). Undefined when there is none. */
function findBrassPair(entry: ValidatedCatalogEntry, entries: readonly ValidatedCatalogEntry[]): ValidatedCatalogEntry | undefined {
  if (entry.preset === null) return undefined;
  const [from, to] = brassRoleOf(entry.lowLevel) === 'stabs' ? ['Staccato', 'Legato'] : ['Legato', 'Staccato'];
  const lowLevel = swap(entry.lowLevel, from, to);
  const preset = swap(entry.preset, from, to);
  return entries.find((e) => e.lowLevel === lowLevel && e.preset === preset);
}

/** The other recording of the same brass sound; throws when the sound has none. */
export function brassPairOf(entry: ValidatedCatalogEntry, entries: readonly ValidatedCatalogEntry[]): ValidatedCatalogEntry {
  const pair = findBrassPair(entry, entries);
  if (!pair) {
    const missing = brassRoleOf(entry.lowLevel) === 'stabs' ? 'Legato' : 'Staccato';
    throw new Error(`brassPairOf: brass sound "${entry.preset}" (${entry.id}) has no ${missing} recording`);
  }
  return pair;
}

/** The brass rows that have a pair (the brass writer uses only these). */
export function pairedBrass(entries: readonly ValidatedCatalogEntry[]): ValidatedCatalogEntry[] {
  return entries.filter((e) => e.lowLevel.startsWith('popBrass') && findBrassPair(e, entries) !== undefined);
}
