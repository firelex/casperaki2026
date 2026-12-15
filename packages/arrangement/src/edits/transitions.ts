// Section transitions (risers, impacts, reverses, crashes, percussion fills,
// snare rolls) switched on or off by the user, for one section or several.
// A section holds at most one transition of each type (keyed by type), at the
// start, in the middle or at the end of the section.

import { createRng } from '@casperaki/music-theory';
import { baseGenre, isSilentLane, parseSong, rollPlace, rollRoom, snareRollAt, NoSnareRollError, ROLL_LANES, type RollPattern, type RollRise, type RollStepsPerBar, type Song } from '@casperaki/song-schema';

import { buildEdmSnareRollPattern } from '../arrangement-polish/edm-snare-roll.js';
import { EDM_SNARE_DRUM_ROLL, EDM_SNARE_ROLL_MAX_BARS } from '../arrangement-polish/transitions.js';
import { TrackEditError } from './track-edits.js';
import { loadValidatedCatalog } from '../catalog/validated-catalog.js';
import {
  finalChordRootForSegment,
  isSwappableTransition,
  isTransitionSoundFor,
  pickTransitionSound,
  resolveTransitionSound,
  pickSnareRollSounds,
} from '../transitions/sound.js';

export type TransitionPlacement = 'beginningOfSegment' | 'midSegment' | 'endOfSegment';

/** The transitions the engine plays, with where each can sit (as the generator places them). */
export const TRANSITION_TYPES: readonly { type: string; label: string; placements: readonly TransitionPlacement[] }[] = [
  { type: 'cymbalsCrashHit', label: 'Crash', placements: ['beginningOfSegment'] },
  { type: 'fxHighImpact', label: 'High impact', placements: ['beginningOfSegment'] },
  { type: 'fxLowImpact', label: 'Low impact', placements: ['beginningOfSegment'] },
  { type: 'fxDownlifter', label: 'Downlifter', placements: ['beginningOfSegment'] },
  { type: 'fxTransition', label: 'Transition sweep', placements: ['beginningOfSegment'] },
  { type: 'fxReverse', label: 'Reverse', placements: ['beginningOfSegment', 'endOfSegment'] },
  { type: 'fxTonalReverse', label: 'Tonal reverse', placements: ['beginningOfSegment', 'endOfSegment'] },
  { type: 'fxNoiseRise', label: 'Noise rise', placements: ['beginningOfSegment', 'endOfSegment'] },
  { type: 'fxUplifter', label: 'Uplifter', placements: ['endOfSegment'] },
  { type: 'percussionBreaksFills', label: 'Percussion fill', placements: ['midSegment'] },
  { type: 'percussionBreaksBuildups', label: 'Percussion build-up', placements: ['midSegment'] },
  { type: EDM_SNARE_DRUM_ROLL, label: 'Snare roll', placements: ['endOfSegment'] },
];

export interface SetTransitionRequest {
  readonly segments: readonly string[];
  readonly type: string;
  readonly placement: TransitionPlacement;
  /** true: add, or change the placement / sound of the one already there; false: remove. */
  readonly on: boolean;
  /**
   * The sound to play (library-sound transitions only; for tonal reverses and
   * percussion fills / build-ups it names the pack — see ../transitions/sound.ts).
   * Left out: the sound already there is kept, a new transition gets the
   * generator's pick.
   */
  readonly soundId?: string;
}

export function setTransition(working: Song, req: SetTransitionRequest): Song {
  const def = TRANSITION_TYPES.find((t) => t.type === req.type);
  if (!def) throw new TrackEditError(400, 'unknown_transition', `Unknown transition "${req.type}".`);
  if (!def.placements.includes(req.placement)) {
    throw new TrackEditError(400, 'bad_placement', `${def.label} cannot sit at ${req.placement} (only ${def.placements.join(', ')}).`);
  }
  if (req.segments.length === 0) throw new TrackEditError(400, 'no_sections', 'Name at least one section.');
  if (req.soundId !== undefined) {
    if (!req.on) throw new TrackEditError(400, 'bad_request', 'A sound can only be given when switching a transition on.');
    if (!isSwappableTransition(req.type)) throw new TrackEditError(400, 'not_swappable', `The ${def.label.toLowerCase()} has no sound to choose.`);
    if (!isTransitionSoundFor(loadValidatedCatalog(), req.type, req.soundId)) {
      throw new TrackEditError(400, 'sound_not_for_transition', `Sound ${req.soundId} is not a ${def.label.toLowerCase()} sound.`);
    }
  }
  const arrangement = { ...working.arrangement };
  for (const name of req.segments) {
    const seg = working.songStructure.find((s) => s.name === name);
    const payload = arrangement[name];
    if (!seg || !payload) throw new TrackEditError(400, 'unknown_section', `The song has no section "${name}".`);
    const transitions = { ...(payload.transitions ?? {}) } as Record<string, unknown>;
    if (!req.on) {
      delete transitions[req.type];
    } else {
      const existing = transitions[req.type] as Record<string, unknown> | undefined;
      const entry: Record<string, unknown> = { ...(existing ?? {}), type: req.type, placement: req.placement };
      if (req.type === EDM_SNARE_DRUM_ROLL) {
        const sounds = rollSoundsFor(working, name, req, existing);
        delete entry['soundId2'];
        Object.assign(entry, sounds);
      }
      else if (isSwappableTransition(req.type)) {
        entry['soundId'] = soundFor(working, seg, req, existing);
      }
      if (req.type === EDM_SNARE_DRUM_ROLL && !existing) {
        const bars = Math.min(seg.bars.length, EDM_SNARE_ROLL_MAX_BARS);
        const seed = String((working.generator?.params as { seed?: unknown } | undefined)?.seed ?? working.title);
        const roll = buildEdmSnareRollPattern(createRng(`${seed}/userSnareRoll/${name}`), bars);
        entry['pattern'] = roll.pattern;
        entry['lengthInBars'] = roll.lengthInBars;
      }
      transitions[req.type] = entry;
    }
    arrangement[name] = { ...payload, transitions } as typeof payload;
  }
  return parseSong({ ...working, arrangement });
}

/** A snare roll's snares: the one asked for on both channels (soundId alone), the ones already there, or two picked
 *  as the generator picks them. */
function rollSoundsFor(working: Song, section: string, req: SetTransitionRequest, existing: Record<string, unknown> | undefined): { soundId: string; soundId2?: string } {
  if (req.soundId !== undefined) return { soundId: req.soundId };
  if (typeof existing?.['soundId'] === 'string') {
    return { soundId: existing['soundId'], ...(typeof existing['soundId2'] === 'string' ? { soundId2: existing['soundId2'] } : {}) };
  }
  const seed = String((working.generator?.params as { seed?: unknown } | undefined)?.seed ?? working.title);
  const [soundId, soundId2] = pickSnareRollSounds(loadValidatedCatalog(), `${seed}/user`, `${section}:${req.type}`);
  return { soundId, soundId2 };
}

/** The sound a transition plays in a section: the one asked for, the one already there, or the generator's pick. */
function soundFor(
  working: Song,
  seg: Song['songStructure'][number],
  req: SetTransitionRequest,
  existing: Record<string, unknown> | undefined,
): string {
  const catalog = loadValidatedCatalog();
  const label = TRANSITION_TYPES.find((t) => t.type === req.type)!.label.toLowerCase();
  const ctx = { tempo: working.bpm, finalChordRoot: finalChordRootForSegment(seg.bars) };
  const wanted = req.soundId ?? (typeof existing?.['soundId'] === 'string' ? (existing['soundId'] as string) : undefined);
  if (wanted) {
    // A tonal pack must have a recording in this section's key.
    try {
      resolveTransitionSound(catalog, req.type, wanted, ctx);
    } catch (err) {
      throw new TrackEditError(400, 'sound_does_not_fit', `${seg.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    return wanted;
  }
  if (!working.genre) throw new TrackEditError(400, 'no_genre', 'The song has no genre to pick a transition sound for.');
  const seed = String((working.generator?.params as { seed?: unknown } | undefined)?.seed ?? working.title);
  const picked = pickTransitionSound(catalog, req.type, { genre: baseGenre(working.genre), ...ctx }, `${seed}/user`, seg.name);
  if (!picked) throw new TrackEditError(400, 'no_sound', `No ${label} recording fits ${seg.name}.`);
  return picked.entry.id;
}

/** setRoll: one snare roll's settings. Fields left out stay as they are. */
export interface SetRollRequest {
  readonly section: string;
  /** The bar the roll runs up to, for a roll in the middle of a section; left out: the section's roll (at its end, or
   *  its only one). */
  readonly atBar?: number;
  readonly lengthInBars?: number;
  /** 32 (32nd notes) or 192 (fine enough for triplets). */
  readonly stepsPerBar?: RollStepsPerBar;
  /** 'x' (hit) or '0' (rest) a step, lengthInBars × stepsPerBar steps; replaces the whole pattern (no snareDrum2, or
   *  one with no hit: the second snare plays nothing). */
  readonly pattern?: RollPattern;
  /** Velocity from fromVelocity to toVelocity (0 to 1) and pitch up by semitones, from the roll's first hit to its last;
   *  null: no rise (a stored one is taken away). */
  readonly rise?: RollRise | null;
  /** The snare on the first lane; the second snare stays. */
  readonly soundId?: string;
  /** The snare on the second lane; the first stays. null: none of its own (the second snare plays the first's sound). */
  readonly soundId2?: string | null;
}

/**
 * Edit one snare roll of a section (the Roll panel in the transitions window): its length, steps a bar, pattern, rise
 * and two snares. Throws (TrackEditError 400) on a section without that roll, a pattern that is not lengthInBars ×
 * stepsPerBar steps of 'x' and '0', a roll longer than the bars before its end, a rise out of range or a sound that is
 * not a snare-roll sound.
 */
export function setRoll(working: Song, req: SetRollRequest): Song {
  const refuse = (code: string, message: string): never => {
    throw new TrackEditError(400, code, message);
  };
  const seg = working.songStructure.find((s) => s.name === req.section);
  if (!seg) return refuse('unknown_section', `The song has no section "${req.section}".`);
  let roll;
  try {
    roll = snareRollAt(working, req.section, req.atBar);
  } catch (err) {
    // Only a missing roll is the request's fault; a broken stored roll is a data error and goes up as it is.
    if (err instanceof NoSnareRollError) return refuse('no_roll', err.message);
    throw err;
  }
  const place = rollPlace(req.section, roll.atBar);
  const lengthInBars = req.lengthInBars ?? roll.lengthInBars;
  const stepsPerBar = req.stepsPerBar ?? roll.stepsPerBar;
  const room = rollRoom(seg.bars.length, roll.atBar);
  if (!Number.isInteger(lengthInBars) || lengthInBars < 1 || lengthInBars > room) {
    refuse('bad_length', `The roll up to ${place} can be 1 to ${room} bars long, not ${lengthInBars}.`);
  }
  if (stepsPerBar !== 32 && stepsPerBar !== 192) refuse('bad_steps', `A roll has 32 or 192 steps a bar, not ${String(stepsPerBar)}.`);
  const pattern = req.pattern ?? roll.pattern;
  const steps = lengthInBars * stepsPerBar;
  for (const lane of ROLL_LANES) {
    const grid = pattern[lane];
    if (grid === undefined) continue;
    if (grid.length !== steps) {
      refuse('bad_pattern', `The roll up to ${place}: the ${lane} pattern has ${grid.length} steps, but ${lengthInBars} bars of ${stepsPerBar} steps are ${steps}.`);
    }
    if (!/^[x0]*$/u.test(grid)) refuse('bad_pattern', `The roll up to ${place}: the ${lane} pattern may hold only x (a hit) and 0 (a rest).`);
  }
  // Left out: the roll's rise as it is (an edit of other fields); null: no rise.
  const rise = req.rise === undefined ? roll.rise : req.rise === null ? undefined : req.rise;
  if (req.rise !== undefined && req.rise !== null) {
    for (const k of ['fromVelocity', 'toVelocity'] as const) {
      const v = req.rise[k];
      if (!(typeof v === 'number' && v >= 0 && v <= 1)) refuse('bad_rise', `A roll's ${k} is 0 to 1, not ${String(v)}.`);
    }
    const st = req.rise.semitones;
    if (!(Number.isInteger(st) && st >= 0 && st <= 24)) refuse('bad_rise', `A roll rises by a whole number of semitones from 0 to 24, not ${String(st)}.`);
  }
  const catalog = loadValidatedCatalog();
  for (const id of [req.soundId, req.soundId2]) {
    if (id !== undefined && id !== null && !isTransitionSoundFor(catalog, EDM_SNARE_DRUM_ROLL, id)) refuse('sound_not_for_transition', `Sound ${id} is not a snare-roll snare.`);
  }
  const transitions = { ...(working.arrangement[req.section]!.transitions ?? {}) } as Record<string, unknown>;
  const { stepsPerBar: _s, pattern: _p, rise: _r, soundId: _i1, soundId2: _i2, ...kept } = transitions[roll.key] as Record<string, unknown>;
  const soundId = req.soundId ?? roll.soundId;
  // Left out: the second snare as it is; null: none of its own.
  const soundId2 = req.soundId2 === undefined ? roll.soundId2 : req.soundId2 === null ? undefined : req.soundId2;
  transitions[roll.key] = {
    ...kept,
    lengthInBars,
    // 32 steps a bar is the stored default (not written).
    ...(stepsPerBar === 192 ? { stepsPerBar } : {}),
    pattern: { snareDrum1: pattern.snareDrum1, ...(pattern.snareDrum2 !== undefined && !isSilentLane(pattern.snareDrum2) ? { snareDrum2: pattern.snareDrum2 } : {}) },
    ...(rise !== undefined ? { rise: { fromVelocity: rise.fromVelocity, semitones: rise.semitones, toVelocity: rise.toVelocity } } : {}),
    ...(soundId !== undefined ? { soundId } : {}),
    ...(soundId2 !== undefined ? { soundId2 } : {}),
  };
  const payload = working.arrangement[req.section]!;
  return parseSong({ ...working, arrangement: { ...working.arrangement, [req.section]: { ...payload, transitions } } });
}
