// Muting or deleting single vocal chops (docs/superpowers/specs/2026-12-13-chop-by-chop-design.md; owner 2026-12-13:
// "a separate chop track where I can remove or mute individual chops"). A change is new options for the brain to cut
// the section's chops again with (POST /api/uploads/section-chops): the chops switched off by their key.
import type { ChopOptions } from '@casperaki/song-schema';
import { chopsOverlap } from '@casperaki/song-schema/schemas';

/** 'overlap': run into the next sung word; 'clean': cut before it (owner 2026-12-13). */
export type ChopAction = 'mute' | 'unmute' | 'delete' | 'overlap' | 'clean';

/** The options with the chops `keys` muted, unmuted, deleted (a deleted chop is no longer muted: it is gone), or
 *  running into the next word or cut clean (flipped from the section's setting where that differs). */
export function chopEdit(options: ChopOptions, keys: readonly string[], action: ChopAction): ChopOptions {
  if (keys.length === 0) throw new Error('chopEdit: no chop named');
  const named = new Set(keys);
  if (action === 'overlap' || action === 'clean') {
    const flip = (options.overlapFlip ?? []).filter((k) => !named.has(k));
    if ((action === 'overlap') !== chopsOverlap(options)) flip.push(...keys);
    return { ...options, overlapFlip: flip };
  }
  const muted = (options.muted ?? []).filter((k) => !named.has(k));
  const removed = (options.removed ?? []).filter((k) => !named.has(k));
  if (action === 'mute') muted.push(...keys);
  if (action === 'delete') removed.push(...keys);
  return { ...options, muted, removed };
}

/** What makes the riff (where its chops fall): when one of these changes, the chop keys mean other chops. */
const RIFF_FIELDS = ['variation', 'rhythm', 'notes', 'fifth', 'octave'] as const;

/** Edit vocal chops… Apply: the new options keeping the chops muted or deleted before (`was`), unless the riff
 *  changed (then they mean other chops, so they are dropped). */
export function carryChopEdits(was: ChopOptions | undefined, next: ChopOptions): ChopOptions {
  const { muted: _m, removed: _r, overlapFlip: _f, ...fresh } = next;
  if (was === undefined) return fresh;
  if (RIFF_FIELDS.some((f) => was[f] !== next[f])) return fresh;
  return {
    ...fresh,
    ...(was.muted !== undefined && was.muted.length > 0 ? { muted: [...was.muted] } : {}),
    ...(was.removed !== undefined && was.removed.length > 0 ? { removed: [...was.removed] } : {}),
    ...(was.overlapFlip !== undefined && was.overlapFlip.length > 0 ? { overlapFlip: [...was.overlapFlip] } : {}),
  };
}
