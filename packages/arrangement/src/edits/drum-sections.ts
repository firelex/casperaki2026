// Per-section drum edits (owner 2026-12-13, docs/superpowers/specs/2026-12-13-section-edits-design.md): a section's
// drum pattern chosen from the generator's overrides, and a new fill at its end. Recorded in generator params, so later
// regenerations keep them; only those sections of the Drums track change.

import { parseSong, type SegmentPayload, type Song } from '@casperaki/song-schema';

import { DRUM_OVERRIDES_PARAM, DRUM_PATTERN_CHOICES, chosenDrumOverridesOf, type DrumPatternChoice } from '../arrangement-polish/overrides.js';
import { SECTION_FILLS_PARAM } from '../arrangement-polish/fills.js';
import type { FillSize } from '../arrangement-polish/fill-vocabulary.js';
import { orchestrate } from '../orchestrate/index.js';
import { generatorParams, generatorSections, refuseMusicProgramSong, spliceTrack, TrackEditError } from './track-edits.js';

const DRUMS = 'Drums';
const END_FILL = 'patternEndOfSegment';

function checkSections(working: Song, sections: readonly string[]): void {
  if (sections.length === 0) throw new TrackEditError(400, 'no_section', 'No sections named.');
  for (const s of sections) {
    const a = working.arrangement[s];
    if (!a) throw new TrackEditError(400, 'unknown_section', `The song has no section "${s}".`);
    if (a.overrides[DRUMS] === undefined) throw new TrackEditError(400, 'no_drums', `The drums do not play in ${s}.`);
  }
}

function withInner(working: Song, inner: Record<string, unknown>): Song {
  return {
    ...working,
    generator: { ...working.generator!, params: { ...(working.generator!.params as Record<string, unknown>), params: inner } },
  };
}

/**
 * The song with `sections`' drum pattern set to `pattern` (one of DRUM_PATTERN_CHOICES), or back to the generator's
 * own choice (null). The Drums track of those sections is regenerated: its hits there, hand-set ones too, are the new
 * pattern's; its fills stay.
 */
export function setDrumPattern(working: Song, edit: { readonly sections: readonly string[]; readonly pattern: DrumPatternChoice | null }): Song {
  refuseMusicProgramSong(working, 'Drum pattern');
  checkSections(working, edit.sections);
  if (edit.pattern !== null && !DRUM_PATTERN_CHOICES.includes(edit.pattern)) throw new TrackEditError(400, 'bad_pattern', `"${edit.pattern}" is not a drum pattern.`);
  const params = generatorParams(working);
  const base = orchestrate(params);
  const chosen: Record<string, DrumPatternChoice> = { ...chosenDrumOverridesOf(params.params) };
  for (const s of generatorSections(base, edit.sections)) {
    if (edit.pattern === null) delete chosen[s];
    else chosen[s] = edit.pattern;
  }
  const inner: Record<string, unknown> = { ...(params.params ?? {}), [DRUM_OVERRIDES_PARAM]: chosen };
  if (Object.keys(chosen).length === 0) delete inner[DRUM_OVERRIDES_PARAM];
  const regenerated = orchestrate({ ...params, params: inner });
  const only = new Set(edit.sections);
  const spliced = spliceTrack(working, regenerated, DRUMS, undefined, (s) => only.has(s));
  // the fills stay as they were (spliceTrack brings the regenerated ones)
  const arrangement: Record<string, SegmentPayload> = { ...spliced.arrangement };
  for (const s of only) {
    const fills = { ...spliced.arrangement[s]!.fills };
    const was = working.arrangement[s]!.fills[DRUMS];
    if (was !== undefined) fills[DRUMS] = was;
    else delete fills[DRUMS];
    arrangement[s] = { ...spliced.arrangement[s]!, fills };
  }
  return parseSong(withInner({ ...spliced, arrangement }, inner));
}

/**
 * The song with a new fill ending each of `sections` (owner 2026-12-13: New fill): another fill of `size` from the
 * song's own figures, or none (null). The fills inside the sections and their drum pattern stay.
 */
export function newSectionFill(working: Song, edit: { readonly sections: readonly string[]; readonly size: FillSize | null }): Song {
  refuseMusicProgramSong(working, 'New fill');
  checkSections(working, edit.sections);
  const params = generatorParams(working);
  const base = orchestrate(params);
  const raw = params.params?.[SECTION_FILLS_PARAM];
  const own: Record<string, Record<string, unknown>> = raw === undefined ? {} : structuredClone(raw as Record<string, Record<string, unknown>>);
  for (const s of generatorSections(base, edit.sections)) {
    const slots = { ...(own[s] ?? {}) };
    const was = slots[END_FILL] as { take?: unknown } | null | undefined;
    const take = was !== null && was !== undefined && typeof was.take === 'number' ? was.take + 1 : 1;
    slots[END_FILL] = edit.size === null ? null : { size: edit.size, take };
    own[s] = slots;
  }
  const inner: Record<string, unknown> = { ...(params.params ?? {}), [SECTION_FILLS_PARAM]: own };
  const regenerated = orchestrate({ ...params, params: inner });
  const arrangement: Record<string, SegmentPayload> = { ...working.arrangement };
  for (const s of edit.sections) {
    const src = regenerated.arrangement[s] !== undefined ? s : generatorSections(base, [s])[0]!;
    const fill = regenerated.arrangement[src]?.fills[DRUMS];
    const fills = { ...working.arrangement[s]!.fills };
    if (fill !== undefined) fills[DRUMS] = structuredClone(fill);
    else delete fills[DRUMS];
    arrangement[s] = { ...working.arrangement[s]!, fills };
  }
  return parseSong(withInner({ ...working, arrangement }, inner));
}
